import { runInNewContext } from 'node:vm'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACCENTS,
  ACCENT_KEY,
  DEFAULT_ACCENT,
  accentBootScript,
  accentCssVariables,
  accentPairs,
  accentTokens,
  applyAccent,
  isAccentHex,
  parseAccent,
  readAccent,
  removeAccent,
  writeAccent,
  type AccentTheme,
} from '@/utils/accent'

/**
 * Accent customisation: the presets, hex validation, device-local store, and
 * the pure colour helper with WCAG contrast checks on every surface, fill and
 * accent wash. Also runs the boot script in a standalone context to pin it
 * against the helper.
 */

type Rgb = [number, number, number]

function rgbOf(value: string): Rgb {
  const n = parseInt(value.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgbOfSoft(value: string): Rgb {
  const match = /^rgb\((\d+) (\d+) (\d+) \/ (0\.12|0\.14)\)$/.exec(value)
  if (!match) throw new Error(`Unexpected soft colour ${value}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function luminance([r, g, b]: Rgb): number {
  return (
    [r, g, b]
      .map((value) => {
        const channel = value / 255
        return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
      })
      .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index]!, 0)
  )
}

function contrast(a: Rgb, b: Rgb): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

function over(bg: Rgb, color: Rgb, alpha: number): Rgb {
  return [
    bg[0] * (1 - alpha) + color[0] * alpha,
    bg[1] * (1 - alpha) + color[1] * alpha,
    bg[2] * (1 - alpha) + color[2] * alpha,
  ]
}

const SURFACES: Record<AccentTheme, Rgb[]> = {
  light: [
    [244, 240, 233],
    [251, 249, 245],
    [251, 249, 245],
  ],
  dark: [
    [14, 12, 10],
    [23, 21, 18],
    [27, 24, 21],
  ],
}

const FILL: Record<AccentTheme, { color: Rgb; alpha: number; softAlpha: number }> = {
  light: { color: [40, 30, 20], alpha: 0.05, softAlpha: 0.12 },
  dark: { color: [255, 238, 214], alpha: 0.055, softAlpha: 0.14 },
}

/** Every text background: each surface bare, its grouped fill, and the accent wash over both. */
function textBackgrounds(theme: AccentTheme, soft: Rgb): Rgb[] {
  const data = FILL[theme]
  const result: Rgb[] = []
  for (const surface of SURFACES[theme]) {
    const fill = over(surface, data.color, data.alpha)
    result.push(surface)
    result.push(fill)
    result.push(over(surface, soft, data.softAlpha))
    result.push(over(fill, soft, data.softAlpha))
  }
  return result
}

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

type FakeDocument = {
  attributes: Map<string, string>
  styles: Map<string, string>
  documentElement: {
    setAttribute: (name: string, value: string) => void
    removeAttribute: (name: string) => void
    style: {
      setProperty: (name: string, value: string) => void
      removeProperty: (name: string) => void
    }
  }
}

function fakeDocument(initial?: { attributes?: Record<string, string>; styles?: Record<string, string> }): FakeDocument {
  const attributes = new Map(Object.entries(initial?.attributes ?? {}))
  const styles = new Map(Object.entries(initial?.styles ?? {}))
  return {
    attributes,
    styles,
    documentElement: {
      setAttribute: (name: string, value: string) => void attributes.set(name, value),
      removeAttribute: (name: string) => void attributes.delete(name),
      style: {
        setProperty: (name: string, value: string) => void styles.set(name, value),
        removeProperty: (name: string) => void styles.delete(name),
      },
    },
  }
}

describe('presets and hex validation', () => {
  it('keeps the five presets as lowercase #rrggbb and Lamp as the default', () => {
    expect(ACCENTS).toEqual({
      lamp: '#efb768',
      sage: '#9cc58a',
      sky: '#8fb8e8',
      iris: '#bc9dea',
      rose: '#ef9fae',
    })
    expect(DEFAULT_ACCENT).toBe('#efb768')
    expect(Object.keys(ACCENTS)).toEqual(['lamp', 'sage', 'sky', 'iris', 'rose'])
  })

  it('validates #rrggbb and normalises to lowercase', () => {
    expect(isAccentHex('#efb768')).toBe(true)
    expect(isAccentHex('#EFB768')).toBe(true)
    expect(isAccentHex('#000000')).toBe(true)
    expect(isAccentHex('#ffffff')).toBe(true)
    for (const bad of ['#fff', 'efb768', '#efb7680', '#gggggg', '#12345z', '', null, undefined, 123]) {
      expect(isAccentHex(bad), String(bad)).toBe(false)
    }
    expect(parseAccent('#ABC123')).toBe('#abc123')
    expect(parseAccent(' jade ')).toBeNull()
    expect(parseAccent(null)).toBeNull()
    expect(parseAccent(undefined)).toBeNull()
  })

  it('reads, writes, clears and falls back to Lamp, surviving broken storage', () => {
    const storage = memoryStorage()
    expect(readAccent(storage)).toBe(DEFAULT_ACCENT)
    writeAccent(storage, '#8FB8E8')
    expect(storage.items.get(ACCENT_KEY)).toBe('#8fb8e8')
    expect(readAccent(storage)).toBe('#8fb8e8')

    writeAccent(storage, 'not-a-colour')
    expect(storage.items.get(ACCENT_KEY)).toBe('#8fb8e8')

    removeAccent(storage)
    expect(storage.items.has(ACCENT_KEY)).toBe(false)
    expect(readAccent(storage)).toBe(DEFAULT_ACCENT)

    storage.setItem(ACCENT_KEY, '#EF9FAE')
    expect(readAccent(storage)).toBe('#ef9fae')

    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    expect(readAccent(broken)).toBe(DEFAULT_ACCENT)
    expect(() => writeAccent(broken, '#efb768')).not.toThrow()
    expect(() => removeAccent(broken)).not.toThrow()

    // Sign-out keeps the device's accent (outside `libellus.`).
    expect(ACCENT_KEY.startsWith('libellus.')).toBe(false)
    expect(ACCENT_KEY).toBe('libellus-accent')
  })
})

describe('theme tokens', () => {
  const presets = Object.values(ACCENTS)
  const custom = ['#000000', '#ffffff', '#777777', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#123456', '#ABCDEF']
  const all = [...presets, ...custom]

  it('keeps Lamp exactly as the design tokens in both themes', () => {
    expect(accentTokens(ACCENTS.lamp, 'light')).toEqual({
      accent: '#b8782a',
      ink: '#845418',
      soft: 'rgb(184 120 42 / 0.12)',
    })
    expect(accentTokens(ACCENTS.lamp, 'dark')).toEqual({
      accent: '#efb768',
      ink: '#efb768',
      soft: 'rgb(239 183 104 / 0.14)',
    })
    // Any spelling of the same colour is Lamp.
    expect(accentTokens('#EFB768', 'light')).toEqual(accentTokens(ACCENTS.lamp, 'light'))
  })

  it('returns only accent, ink and soft (never star or other tokens)', () => {
    for (const hex of all) {
      for (const theme of ['light', 'dark'] as const) {
        expect(Object.keys(accentTokens(hex, theme)).sort()).toEqual(['accent', 'ink', 'soft'])
      }
    }
  })

  it('keeps the dark preset accents as designed and derives light equivalents', () => {
    for (const name of ['sage', 'sky', 'iris', 'rose'] as const) {
      const hex = ACCENTS[name]
      const dark = accentTokens(hex, 'dark')
      expect(dark.accent).toBe(hex)
      expect(dark.ink).toBe(hex)
      const light = accentTokens(hex, 'light')
      expect(light.accent).not.toBe(hex)
      expect(light.accent).toMatch(/^#[0-9a-f]{6}$/)
      expect(light.ink).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('meets 4.5:1 for ink on every surface, grouped fill and accent wash over fill (presets and extreme custom, both themes)', () => {
    for (const hex of all) {
      for (const theme of ['light', 'dark'] as const) {
        const tokens = accentTokens(hex, theme)
        const ink = rgbOf(tokens.ink)
        const soft = rgbOfSoft(tokens.soft)
        expect(soft, `${hex} ${theme} soft`).toEqual(rgbOf(tokens.accent))
        expect(tokens.soft).toMatch(new RegExp(`/ ${theme === 'light' ? '0\\.12' : '0\\.14'}\\)$`))
        for (const bg of textBackgrounds(theme, soft)) {
          expect(
            contrast(ink, bg),
            `${hex} ${theme} ink ${tokens.ink} against ${bg.map(Math.round).join(',')}`,
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('keeps the accent visible (>= 3:1) on every surface and grouped fill (presets and extreme custom)', () => {
    for (const hex of all) {
      for (const theme of ['light', 'dark'] as const) {
        const tokens = accentTokens(hex, theme)
        const accent = rgbOf(tokens.accent)
        const data = FILL[theme]
        for (const surface of SURFACES[theme]) {
          expect(contrast(accent, surface), `${hex} ${theme} accent on surface`).toBeGreaterThanOrEqual(3)
          if (hex !== ACCENTS.lamp) {
            const fill = over(surface, data.color, data.alpha)
            expect(contrast(accent, fill), `${hex} ${theme} accent on fill`).toBeGreaterThanOrEqual(3)
          }
        }
      }
    }
  })

  it('pairs light and dark tokens and lowercases its input', () => {
    expect(accentPairs('#8FB8E8')).toEqual({
      light: accentTokens('#8fb8e8', 'light'),
      dark: accentTokens('#8fb8e8', 'dark'),
    })
    expect(accentPairs('bogus')).toEqual(accentPairs(ACCENTS.lamp))
  })
})

describe('putting the accent on the page', () => {
  it('sets data-accent and the six paired custom properties for a custom colour', () => {
    const doc = fakeDocument()
    applyAccent(doc, '#8FB8E8')
    expect(doc.attributes.get('data-accent')).toBe('#8fb8e8')
    const expected = accentCssVariables('#8fb8e8')
    expect(doc.styles.size).toBe(6)
    for (const [name, value] of Object.entries(expected)) expect(doc.styles.get(name)).toBe(value)
  })

  it('clears the overrides for Lamp and for an invalid value', () => {
    const doc = fakeDocument()
    applyAccent(doc, ACCENTS.sage)
    expect(doc.attributes.has('data-accent')).toBe(true)
    expect(doc.styles.size).toBe(6)

    applyAccent(doc, ACCENTS.lamp)
    expect(doc.attributes.has('data-accent')).toBe(false)
    expect(doc.styles.size).toBe(0)

    applyAccent(doc, ACCENTS.sky)
    applyAccent(doc, 'not-a-colour')
    expect(doc.attributes.has('data-accent')).toBe(false)
    expect(doc.styles.size).toBe(0)
  })
})

describe('the boot script, before the first paint', () => {
  const run = (stored: Record<string, string>, doc = fakeDocument()) => {
    runInNewContext(accentBootScript(), { localStorage: memoryStorage(stored), document: doc })
    return doc
  }
  const custom = ['#9cc58a', '#8fb8e8', '#bc9dea', '#ef9fae', '#000000', '#ffffff', '#ff0000', '#0000ff', '#777777', '#123456']

  it('sets the same paired values as the pure helper for presets and extreme custom values', () => {
    for (const hex of custom) {
      const doc = run({ [ACCENT_KEY]: hex })
      expect(doc.attributes.get('data-accent'), hex).toBe(hex)
      const expected = accentCssVariables(hex)
      for (const [name, value] of Object.entries(expected)) {
        expect(doc.styles.get(name), `${hex} ${name}`).toBe(value)
      }
    }
  })

  it('normalises uppercase and ignores malformed or missing storage', () => {
    const upper = run({ [ACCENT_KEY]: '#8FB8E8' })
    expect(upper.attributes.get('data-accent')).toBe('#8fb8e8')
    expect(upper.styles.get('--libellus-accent-dark')).toBe(accentTokens('#8fb8e8', 'dark').accent)

    for (const stored of [{}, { [ACCENT_KEY]: '' }, { [ACCENT_KEY]: '#fff' }, { [ACCENT_KEY]: 'efb768' }, { [ACCENT_KEY]: '#gggggg' }]) {
      const doc = run(stored)
      expect(doc.attributes.has('data-accent')).toBe(false)
      expect(doc.styles.size).toBe(0)
    }
  })

  it('clears any old overrides when Lamp is stored or storage is absent', () => {
    const doc = fakeDocument({ attributes: { 'data-accent': '#123456' }, styles: { '--libellus-accent-light': '#123456' } })
    run({ [ACCENT_KEY]: ACCENTS.lamp }, doc)
    expect(doc.attributes.has('data-accent')).toBe(false)
    expect(doc.styles.size).toBe(0)

    expect(() => runInNewContext(accentBootScript(), { document: fakeDocument() })).not.toThrow()
  })
})

describe('the accent store', () => {
  afterEach(() => vi.unstubAllGlobals())

  async function store(storage: ReturnType<typeof memoryStorage>, doc = fakeDocument()) {
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('document', doc)
    setActivePinia(createPinia())
    const { useAccentStore } = await import('@/stores/accent')
    return { accent: useAccentStore(), doc }
  }

  it('starts from the stored colour (Lamp when none) and applies it at boot', async () => {
    const empty = memoryStorage()
    const first = await store(empty)
    expect(first.accent.hex).toBe(ACCENTS.lamp)
    expect(first.doc.attributes.has('data-accent')).toBe(false)

    const stored = memoryStorage({ [ACCENT_KEY]: '#8FB8E8' })
    const second = await store(stored)
    expect(second.accent.hex).toBe('#8fb8e8')
    expect(second.doc.attributes.get('data-accent')).toBe('#8fb8e8')

    const invalid = memoryStorage({ [ACCENT_KEY]: '#fff' })
    const third = await store(invalid)
    expect(third.accent.hex).toBe(ACCENTS.lamp)
  })

  it('set validates, normalises, persists and applies a colour; invalid leaves everything alone', async () => {
    const storage = memoryStorage()
    const { accent, doc } = await store(storage)

    expect(accent.set('#8FB8E8')).toBe(true)
    expect(accent.hex).toBe('#8fb8e8')
    expect(storage.items.get(ACCENT_KEY)).toBe('#8fb8e8')
    expect(doc.attributes.get('data-accent')).toBe('#8fb8e8')
    expect(doc.styles.get('--libellus-accent-soft-dark')).toBe(accentTokens('#8fb8e8', 'dark').soft)

    expect(accent.set('#12345z')).toBe(false)
    expect(accent.set('efb768')).toBe(false)
    expect(accent.set('#fff')).toBe(false)
    expect(accent.hex).toBe('#8fb8e8')
    expect(storage.items.get(ACCENT_KEY)).toBe('#8fb8e8')
    expect(doc.attributes.get('data-accent')).toBe('#8fb8e8')
  })

  it('set Lamp writes the value but clears the custom overrides; reset removes the key and returns to Lamp', async () => {
    const storage = memoryStorage()
    const { accent, doc } = await store(storage)

    accent.set(ACCENTS.sage)
    expect(accent.set(ACCENTS.lamp)).toBe(true)
    expect(accent.hex).toBe(ACCENTS.lamp)
    expect(storage.items.get(ACCENT_KEY)).toBe(ACCENTS.lamp)
    expect(doc.attributes.has('data-accent')).toBe(false)
    expect(doc.styles.size).toBe(0)

    accent.set(ACCENTS.rose)
    accent.reset()
    expect(accent.hex).toBe(ACCENTS.lamp)
    expect(storage.items.has(ACCENT_KEY)).toBe(false)
    expect(doc.attributes.has('data-accent')).toBe(false)
    expect(doc.styles.size).toBe(0)
  })

  it('still works when localStorage throws', async () => {
    const doc = fakeDocument()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked')
        },
        setItem: () => {
          throw new Error('blocked')
        },
        removeItem: () => {
          throw new Error('blocked')
        },
      },
    })
    vi.stubGlobal('document', doc)
    setActivePinia(createPinia())
    const { useAccentStore } = await import('@/stores/accent')
    const accent = useAccentStore()
    expect(accent.hex).toBe(ACCENTS.lamp)
    expect(accent.set(ACCENTS.sky)).toBe(true)
    expect(accent.hex).toBe(ACCENTS.sky)
    expect(doc.attributes.get('data-accent')).toBe(ACCENTS.sky)
    expect(() => accent.reset()).not.toThrow()
    expect(accent.hex).toBe(ACCENTS.lamp)
  })
  it('start re-reads storage and puts it on the page (idempotent with setup)', async () => {
    const storage = memoryStorage()
    const { accent, doc } = await store(storage)
    storage.items.set(ACCENT_KEY, ACCENTS.iris)
    accent.start()
    expect(accent.hex).toBe(ACCENTS.iris)
    expect(doc.attributes.get('data-accent')).toBe(ACCENTS.iris)
    expect(doc.styles.get('--libellus-accent-light')).toBe(accentTokens(ACCENTS.iris, 'light').accent)
    accent.start()
    expect(accent.hex).toBe(ACCENTS.iris)
  })
})
