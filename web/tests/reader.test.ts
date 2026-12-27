import { describe, expect, it } from 'vitest'
import { clearLocalData } from '../app/data/localData'
import { openingPlace, readHighlights, readPlace, writeHighlights, writePlace, type LocalHighlight, type Place } from '../app/data/reader/device'
import { defaultTarget, define, baseLanguage, headwordOf, isDefinable, piecesOf, plain, sourceLanguage, translate, type DeviceTranslator, type Fetch } from '../app/data/reader/lookup'
import { isAhead, progressAt, ProgressWriter, type Timers } from '../app/data/reader/progress'
import { DEFAULT_SETTINGS, parseSettings, readSettings, READER_SETTINGS_KEY, writeSettings } from '../app/data/reader/settings'

/**
 * The built-in reader's data layer (#131, phase 2): its settings, how progress
 * is written, the place and highlights kept on the device, Translate and
 * Define (answers recorded in the shape MyMemory and Wiktionary give, through
 * the injectable `fetch`). What a book's pages lose: tests/reader-markup.test.ts.
 */

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size
    },
  }
}

describe('reader settings', () => {
  it('starts on the printed page, in pages, sepia; the PDF room is pure black', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toMatchObject({ style: 'printed', flow: 'pages', theme: 'sepia', comicTheme: 'black' })
  })

  it('keeps every valid field and drops the rest to the default', () => {
    const raw = JSON.stringify({
      style: 'classic',
      flow: 'scroll',
      theme: 'dark',
      comicTheme: 'sepia',
      size: 6,
      leading: 9,
      margins: -1,
      justify: 'yes',
      translateTo: 'fr',
      extra: 1,
    })
    expect(parseSettings(raw)).toEqual({
      ...DEFAULT_SETTINGS,
      style: 'classic',
      flow: 'scroll',
      theme: 'dark',
      comicTheme: 'sepia',
      size: 6,
      translateTo: 'fr',
    })
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(JSON.stringify({ translateTo: 'french' })).translateTo).toBeNull()
    expect(parseSettings(JSON.stringify({ comicTheme: 'dark' })).comicTheme).toBe('black')
    expect(parseSettings(JSON.stringify({ comicTheme: 'grey' })).comicTheme).toBe('black')
  })

  it('round-trips through storage under a key signing out leaves alone', () => {
    const storage = memoryStorage()
    writeSettings(storage, { ...DEFAULT_SETTINGS, style: 'classic', comicTheme: 'light' })
    expect(READER_SETTINGS_KEY.startsWith('libellus.')).toBe(false)
    expect(readSettings(storage).style).toBe('classic')
    expect(readSettings(storage).comicTheme).toBe('light')
    expect(readSettings(storage).theme).toBe('sepia')
  })
})

describe('reader progress', () => {
  it('is a page of the page count (at least 1 once begun), else a percent', () => {
    expect(progressAt(0, 300)).toEqual({ page: 0 })
    expect(progressAt(0.001, 300)).toEqual({ page: 1 })
    expect(progressAt(0.5, 300)).toEqual({ page: 150 })
    expect(progressAt(1.2, 300)).toEqual({ page: 300 })
    expect(progressAt(0.334, null)).toEqual({ percent: 33 })
  })

  it('only ever goes forward, across units too', () => {
    expect(isAhead({ page: 10 }, null, 100)).toBe(true)
    expect(isAhead({ page: 0 }, null, 100)).toBe(false)
    expect(isAhead({ page: 10 }, { page: 12 }, 100)).toBe(false)
    expect(isAhead({ percent: 40 }, { page: 30 }, 100)).toBe(true)
    expect(isAhead({ page: 30 }, { percent: 40 }, 100)).toBe(false)
  })

  function fakeTimers() {
    let now = 0
    let queue: { at: number; fn: () => void; id: number }[] = []
    let next = 0
    const timers: Timers = {
      set: (fn, ms) => {
        const id = next++
        queue.push({ at: now + ms, fn, id })
        return id
      },
      clear: (id) => (queue = queue.filter((t) => t.id !== id)),
      now: () => now,
    }
    const advance = (ms: number) => {
      now += ms
      const due = queue.filter((t) => t.at <= now)
      queue = queue.filter((t) => t.at > now)
      due.forEach((t) => t.fn())
    }
    return { timers, advance }
  }

  function writerWith(current: { value: { page: number } | null }, enabled = true) {
    const { timers, advance } = fakeTimers()
    const written: unknown[] = []
    const writer = new ProgressWriter({
      current: () => current.value,
      pageCount: () => 100,
      enabled: () => enabled,
      write: (value) => {
        written.push(value)
        current.value = value as { page: number }
      },
      policy: { idleMs: 10_000, minIntervalMs: 60_000 },
      timers,
    })
    return { writer, written, advance }
  }

  it('writes once the member rests on a place, at most once a minute, and at once on closing', () => {
    const { writer, written, advance } = writerWith({ value: { page: 5 } })
    writer.reading()
    writer.saw(0.1)
    advance(9_000)
    expect(written).toEqual([])
    advance(1_000)
    expect(written).toEqual([{ page: 10 }])
    writer.saw(0.12)
    advance(10_000)
    expect(written).toHaveLength(1)
    advance(50_000)
    expect(written).toEqual([{ page: 10 }, { page: 12 }])
    writer.saw(0.2)
    writer.flush()
    expect(written.at(-1)).toEqual({ page: 20 })
  })

  it('leaves opening the book, a look-up, a place behind and a read not under way alone', () => {
    const opened = writerWith({ value: { page: 50 } })
    opened.writer.saw(0.6)
    opened.writer.flush()
    expect(opened.written).toEqual([])

    opened.writer.reading()
    opened.writer.saw(0.4)
    opened.writer.flush()
    expect(opened.written).toEqual([])

    opened.writer.lookingUp()
    opened.writer.saw(0.9)
    opened.advance(100_000)
    expect(opened.written).toEqual([])

    const wanted = writerWith({ value: null }, false)
    wanted.writer.reading()
    wanted.writer.saw(0.3)
    wanted.writer.flush()
    expect(wanted.written).toEqual([])
  })
})

describe('the place and highlights on the device', () => {
  const place = (at: string, fileHash: string, fraction = 0.4): Place => ({ cfi: `epubcfi(/6/4!/4/${fraction * 10})`, fraction, fileHash, at })

  it('opens at the newer place: its CFI for the same copy, else its fraction', () => {
    const local = place('2026-10-06T10:00:00Z', 'a', 0.2)
    const remote = place('2026-10-06T11:00:00Z', 'a', 0.5)
    expect(openingPlace(local, remote, 'a')).toEqual({ cfi: remote.cfi })
    expect(openingPlace(local, remote, 'b')).toEqual({ fraction: 0.5 })
    expect(openingPlace(local, null, 'a')).toEqual({ cfi: local.cfi })
    expect(openingPlace(null, null, 'a')).toBeNull()
  })

  const kept = (over: Partial<LocalHighlight> = {}): LocalHighlight => ({
    id: '00000000-0000-4000-8000-000000000001',
    entryId: 'e1',
    fileHash: 'a'.repeat(64),
    cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:5)',
    index: 1,
    color: 'sage',
    text: 'Gregor',
    note: null,
    createdAt: '2026-10-06T10:00:00.000Z',
    updatedAt: '2026-10-06T10:00:00.000Z',
    deletedAt: null,
    sent: false,
    ...over,
  })

  it('keeps them per member and entry, under the prefix signing out clears', () => {
    const storage = memoryStorage()
    writePlace(storage, 'm1', 'e1', place('2026-10-06T10:00:00Z', 'a'))
    writeHighlights(storage, 'm1', 'e1', [kept()])
    expect(readPlace(storage, 'm1', 'e1')?.fileHash).toBe('a')
    expect(readPlace(storage, 'm2', 'e1')).toBeNull()
    expect(readHighlights(storage, 'm1', 'e1').kept).toHaveLength(1)
    expect(readHighlights(storage, 'm2', 'e1')).toEqual({ kept: [], legacy: [] })
    expect([...storage.map.keys()].every((key) => key.startsWith('libellus.'))).toBe(true)
    writeHighlights(storage, 'm1', 'e1', [])
    expect(readHighlights(storage, 'm1', 'e1')).toEqual({ kept: [], legacy: [] })
  })

  it('forgets them on sign-out with everything else the device kept', () => {
    const storage = memoryStorage()
    writeHighlights(storage, 'm1', 'e1', [kept()])
    writeHighlights(storage, 'm1', 'e2', [kept({ text: '', deletedAt: '2026-10-06T11:00:00.000Z' })])
    expect(clearLocalData(storage)).toEqual(['libellus.reader.highlights.m1.e1', 'libellus.reader.highlights.m1.e2'])
    expect(readHighlights(storage, 'm1', 'e1')).toEqual({ kept: [], legacy: [] })
    expect(readHighlights(storage, 'm1', 'e2')).toEqual({ kept: [], legacy: [] })
  })

  it('keeps a removed highlight as a tombstone', () => {
    const storage = memoryStorage()
    writeHighlights(storage, 'm1', 'e1', [kept({ text: '', deletedAt: '2026-10-06T11:00:00.000Z' })])
    expect(readHighlights(storage, 'm1', 'e1').kept[0]).toMatchObject({ text: '', deletedAt: '2026-10-06T11:00:00.000Z' })
  })

  it('drops what is not a highlight, and tells the ones from before the sync from the synced', () => {
    const storage = memoryStorage()
    storage.setItem(
      'libellus.reader.highlights.m1.e1',
      JSON.stringify([{ cfi: 'x', color: 'neon', text: 't', index: 0 }, { cfi: 'y', color: 'sky', text: 't', index: 2 }, kept({ id: 'h-1' })]),
    )
    const { kept: synced, legacy } = readHighlights(storage, 'm1', 'e1')
    expect(legacy).toEqual([{ cfi: 'y', color: 'sky', text: 't', index: 2 }])
    expect(synced.map((h) => h.id)).toEqual(['h-1'])
  })
})

/** A `fetch` answering from a table of recorded responses; it remembers what was asked. */
function recorded(answer: (url: string) => { status: number; body?: unknown }) {
  const asked: string[] = []
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input)
    asked.push(url)
    const { status, body } = answer(url)
    return new Response(body === undefined ? null : JSON.stringify(body), { status })
  }) as Fetch
  return { fetcher, asked }
}

describe('the source language of a book', () => {
  it('keeps tags MyMemory knows, with the region in capitals', () => {
    expect(sourceLanguage('en')).toBe('en')
    expect(sourceLanguage('EN-us')).toBe('en-US')
    expect(sourceLanguage('pt_br')).toBe('pt-BR')
    expect(sourceLanguage('zh-CN')).toBe('zh-CN')
    expect(sourceLanguage('zh-Hant')).toBe('zh-TW')
    expect(sourceLanguage(' de ')).toBe('de')
    expect(sourceLanguage('sr-Latn')).toBe('sr')
  })
  it('turns the three-letter codes of EPUB metadata into two letters', () => {
    for (const [code, two] of [['eng', 'en'], ['deu', 'de'], ['ger', 'de'], ['fra', 'fr'], ['fre', 'fr'], ['SPA', 'es'], ['nld', 'nl'], ['dut', 'nl'], ['zho', 'zh'], ['rus', 'ru']]) {
      expect(sourceLanguage(code)).toBe(two)
    }
    expect(sourceLanguage('deu-AT')).toBe('de-AT')
  })
  it('names no language for und, mul, zxx, empty and the unknown', () => {
    for (const tag of ['und', 'UND', 'mul', 'zxx', '', '  ', null, undefined, 'xyz', 'e', 'english', '123']) expect(sourceLanguage(tag)).toBeNull()
    expect(baseLanguage('pt-BR')).toBe('pt')
    expect(baseLanguage('und')).toBe('')
  })
})

describe('Translate', () => {
  it('asks the browser first, and only then the service', async () => {
    const device: DeviceTranslator = {
      availability: async () => 'available',
      create: async () => ({ translate: async (text) => `[de] ${text}` }),
    }
    const { fetcher, asked } = recorded(() => ({ status: 500 }))
    expect(await translate(fetcher, 'One morning', 'en', 'de', { device })).toEqual({ data: { text: '[de] One morning', provider: 'device' }, error: null })
    expect(asked).toEqual([])
  })

  it('sends long passages in pieces of whole sentences and joins the answers', async () => {
    const sentence = 'He lay on his armour-like back, and if he lifted his head a little he could see his brown belly. '
    const text = sentence.repeat(10)
    expect(piecesOf(text).every((piece) => new TextEncoder().encode(piece).length <= 450)).toBe(true)
    expect(piecesOf(text).join(' ')).toBe(text.trim())
    expect(piecesOf('word '.repeat(200)).every((piece) => piece.length <= 450)).toBe(true)

    const { fetcher, asked } = recorded(() => ({ status: 200, body: { responseData: { translatedText: 'Er lag.' }, responseStatus: 200 } }))
    const answer = await translate(fetcher, text, 'en', 'de')
    expect(asked.length).toBe(piecesOf(text).length)
    expect(asked[0]).toContain('api.mymemory.translated.net/get?q=')
    expect(asked[0]).toContain('langpair=en|de')
    expect(answer.data?.provider).toBe('service')
    expect(answer.data?.text).toBe(Array(asked.length).fill('Er lag.').join(' '))
  })

  it('never sends und as a language: the service finds the language out, and says which', async () => {
    const { fetcher, asked } = recorded(() => ({ status: 200, body: { responseData: { translatedText: 'Hallo Welt', detectedLanguage: 'en' }, responseStatus: 200 } }))
    for (const from of ['und', '', 'mul', 'xyz']) {
      asked.length = 0
      expect(await translate(fetcher, 'Hello world', from, 'de')).toEqual({ data: { text: 'Hallo Welt', provider: 'service', detected: 'en' }, error: null })
      expect(asked[0]).toContain('langpair=Autodetect|de')
    }
  })

  it('sends a three-letter or regional tag the way MyMemory wants it', async () => {
    const { fetcher, asked } = recorded(() => ({ status: 200, body: { responseData: { translatedText: 'x' }, responseStatus: 200 } }))
    await translate(fetcher, 'Hello', 'eng', 'de')
    await translate(fetcher, 'Olá', 'pt-BR', 'de')
    expect(asked.map((u) => u.split('langpair=')[1])).toEqual(['en|de', 'pt-BR|de'])
  })

  it('asks again by detection when the service does not know the source', async () => {
    const invalid = { responseData: { translatedText: "'XX' IS AN INVALID SOURCE LANGUAGE . EXAMPLE: LANGPAIR=EN|IT" }, quotaFinished: null, responseDetails: "'XX' IS AN INVALID SOURCE LANGUAGE . EXAMPLE: LANGPAIR=EN|IT", responseStatus: '403', matches: '' }
    const { fetcher, asked } = recorded((url) => (url.includes('langpair=xx|') ? { status: 200, body: invalid } : { status: 200, body: { responseData: { translatedText: 'Hallo' }, responseStatus: 200 } }))
    expect((await translate(fetcher, 'Hello', 'xx', 'de')).data?.text).toBe('Hallo')
    expect(asked.map((u) => u.split('langpair=')[1])).toEqual(['xx|de', 'Autodetect|de'])
  })

  it('never hands the service’s own error text on: it is a short code', async () => {
    const refusal = (details: string, status: number | string = '403') => ({ status: 200, body: { responseData: { translatedText: details }, quotaFinished: null, responseDetails: details, responseStatus: status, matches: '' } })
    const invalid = recorded(() => refusal('LANGPAIR=EN|IT USING 2 LETTER ISO'))
    expect(await translate(invalid.fetcher, 'Hello', 'en', 'de')).toEqual({ data: null, error: 'failed' })
    const same = recorded(() => refusal('PLEASE SELECT TWO DISTINCT LANGUAGES'))
    expect(await translate(same.fetcher, 'Guten Morgen', 'und', 'de')).toEqual({ data: null, error: 'same' })
    const other = recorded(() => refusal('SOMETHING NEW WENT WRONG', 500))
    expect(await translate(other.fetcher, 'Hello', 'en', 'de')).toEqual({ data: null, error: 'failed' })
    const empty = recorded(() => ({ status: 200, body: { responseData: { translatedText: '' }, responseStatus: 200 } }))
    expect(await translate(empty.fetcher, 'Hello', 'en', 'de')).toEqual({ data: null, error: 'empty' })
    const limited = recorded(() => ({ status: 429 }))
    expect((await translate(limited.fetcher, 'Hello', 'en', 'de')).error).toBe('quota')
    const down = recorded(() => ({ status: 503 }))
    expect((await translate(down.fetcher, 'Hello', 'en', 'de')).error).toBe('failed')
    const broken = (async () => { throw new TypeError('Failed to fetch') }) as Fetch
    expect((await translate(broken, 'Hello', 'en', 'de')).error).toBe('failed')
  })

  it('says when the day’s quota is used up, or there is no connection', async () => {
    const quota = recorded(() => ({ status: 200, body: { responseData: { translatedText: 'MYMEMORY WARNING' }, quotaFinished: true, responseStatus: 429 } }))
    expect((await translate(quota.fetcher, 'Hello', 'en', 'de')).error).toBe('quota')
    const offline = recorded(() => ({ status: 200 }))
    expect(await translate(offline.fetcher, 'Hello', 'en', 'de', { online: () => false })).toEqual({ data: null, error: 'offline' })
    expect(offline.asked).toEqual([])
  })

  it('goes into the device’s language, or another one for a book in it', () => {
    expect(defaultTarget('de-DE', 'en')).toBe('de')
    expect(defaultTarget('en-GB', 'en')).toBe('de')
    expect(defaultTarget('de', 'de')).toBe('en')
  })
})

describe('Define', () => {
  const wiktionary = {
    en: [
      {
        partOfSpeech: 'Noun',
        definitions: [
          { definition: 'Any <a href="/wiki/insect">insect</a> or animal regarded as &quot;unpleasant&quot;.', examples: ['<i>The barn was overrun with vermin.</i>'] },
          { definition: '' },
        ],
      },
    ],
  }

  it('heads the word as a dictionary does and reads Wiktionary’s answer as plain text', async () => {
    const { fetcher, asked } = recorded((url) => (url.endsWith('/Vermin') ? { status: 404 } : { status: 200, body: wiktionary }))
    const answer = await define(fetcher, '“Vermin,”', 'en')
    expect(asked.map((url) => url.split('/').at(-1))).toEqual(['Vermin', 'vermin'])
    expect(answer.data).toEqual({
      word: 'vermin',
      language: 'en',
      entries: [{ partOfSpeech: 'Noun', senses: [{ definition: 'Any insect or animal regarded as "unpleasant".', examples: ['The barn was overrun with vermin.'] }] }],
    })
  })

  it('has no answer for a word Wiktionary lacks, and needs a connection', async () => {
    const none = recorded(() => ({ status: 404 }))
    expect(await define(none.fetcher, 'Samsa', 'en')).toEqual({ data: null, error: null })
    expect((await define(none.fetcher, 'Samsa', 'en', { online: () => false })).error).toBe('offline')
  })

  it('offers itself for a word or two, not for a passage', () => {
    expect(headwordOf('Gregor’s')).toBe('Gregor')
    expect(plain('a&amp;b &#233; <b>c</b>')).toBe('a&b é c')
    expect(isDefinable('fret saw')).toBe(true)
    expect(isDefinable('One morning, when Gregor')).toBe(false)
  })
})

