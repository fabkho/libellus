import { createPinia, setActivePinia } from 'pinia'
import { reactive, readonly, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PhotoError } from '#layers/chat/app/utils/photo'
import { NOTE_PHOTO_BUCKET, notePhotoPath, PHOTO_QUEUE_MAX_AGE_MS } from '~/data/noteMedia'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

const preparePhotoMock = vi.hoisted(() => vi.fn())
vi.mock('#layers/chat/app/utils/photo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#layers/chat/app/utils/photo')>()
  return { ...actual, preparePhoto: preparePhotoMock }
})
/**
 * The notes store's paging (stores/notes.ts): a chapter's older pages are asked for with the keyset the database orders by, the oldest stored
 * note's (createdAt, id), so notes that share an instant (an import of second-resolution times makes them) are not lost at a page edge, and a
 * refresh keeps the older ones she paged back to. The store runs as it does in Nuxt, with the auto-imports it uses stood in for and a fake
 * backend that is a small notes server answering `book_notes` and `note_messages` with the database's keyset (`created_at, id`, newest first).
 * The database itself is pgTAP's (supabase/tests/book_notes_paging_test.sql), the repository's calls are tests/notes-db.test.ts.
 */

const ME = 'ida'
const ROOM = 'room-1'
const CH = 'chapter-1'
const END = 'chapter-end'
const INSTANT = '2026-11-01T10:00:00+00:00'

const online = ref(true)
const session = reactive<{ member: { id: string; email: string; name?: string } | null }>({ member: { id: ME, email: 'ida@test', name: 'Ida' } })
vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))

type Row = { id: string; createdAt: string }
const server = {
  rows: [] as Row[],
  calls: [] as { fn: string; args: Record<string, unknown> }[],
  uploads: [] as { bucket: string; path: string; blob: Blob; type: string }[],
  previews: [] as Blob[],
  revoked: [] as string[],
  signed: [] as string[],
  gifCalls: [] as Record<string, unknown>[],
  uploadError: null as { message: string; statusCode?: string | number; name?: string } | null,
  uploadReject: false,
  signError: null as { message: string; statusCode?: string | number } | null,
  signGate: null as Promise<void> | null,
  postError: null as { message: string } | null,
  gifAnswer: { data: null, error: null } as { data: unknown; error: unknown },
  prepared: null as Blob | null,
  uploadGate: null as Promise<void> | null,
}
const pad = (n: number) => `n${String(n).padStart(4, '0')}`
const json = (r: Row) => ({
  id: r.id, sectionId: CH, clientId: null, author: { id: 'ben', name: 'Ben', photo: null }, mine: false, body: `Words of ${r.id}`, kind: 'note', visibility: 'friends',
  effectiveVisibility: 'friends', createdAt: r.createdAt, quote: null, reactions: [], myReaction: null,
})
const storedMedia = (args: Record<string, unknown>, kind: 'photo' | 'gif') => ({
  ...json({ id: `stored-${String(args.p_client_id)}`, createdAt: INSTANT }),
  clientId: String(args.p_client_id),
  author: { id: ME, name: 'Ida', photo: null },
  mine: true,
  body: '',
  visibility: args.p_visibility ?? 'friends',
  effectiveVisibility: args.p_visibility ?? 'friends',
  spoiler: args.p_spoiler === true,
  photo: kind === 'photo' ? { path: args.p_object, mime: args.p_mime, width: args.p_width, height: args.p_height } : null,
  gif: kind === 'gif' ? args.p_gif : null,
})
const room = () => ({
  workKey: 'w:1',
  canWrite: true,
  room: {
    id: ROOM,
    chapterCount: 1,
    me: { chapter: 1, finished: false, hand: false, auto: { chapter: 1, finished: false } },
    chapters: [
      { id: CH, position: 1, kind: 'part', count: server.rows.length, unread: 0, open: true, faces: [] },
      { id: END, position: 2, kind: 'end', count: 0, unread: 0, open: false, faces: [] },
    ],
  },
})
/** `order by created_at desc, id desc`, the keyset of `note_messages`, as the migration 20261117010000 words it. */
function noteMessages(args: Record<string, unknown>) {
  const before = args.p_before as string | null
  const beforeId = (args.p_before_id as string | undefined) ?? null
  const sorted = [...server.rows].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
  const kept = sorted.filter((r) => before === null || r.createdAt < before || (beforeId !== null && r.createdAt === before && r.id < beforeId))
  return kept.slice(0, Number(args.p_limit)).map(json)
}
const backend = {
  rpc: async (fn: string, args: Record<string, unknown>) => {
    server.calls.push({ fn, args })
    if (fn === 'book_notes') return { data: room(), error: null }
    if (fn === 'note_messages') return { data: noteMessages(args), error: null }
    if (fn === 'notes_config') return { data: { publicEnabled: false }, error: null }
    if (fn === 'post_note_photo' || fn === 'post_note_gif') {
      if (server.postError) return { data: null, error: server.postError }
      return { data: storedMedia(args, fn === 'post_note_photo' ? 'photo' : 'gif'), error: null }
    }
    return { data: null, error: null }
  },
  storage: {
    from: (bucket: string) => ({
      upload: async (path: string, blob: Blob) => {
        if (server.uploadGate) await server.uploadGate
        if (server.uploadReject) throw new Error('fetch failed')
        if (server.uploadError) return { data: null, error: server.uploadError }
        server.uploads.push({ bucket, path, blob, type: blob.type })
        return { data: { path }, error: null }
      },
      createSignedUrl: async (path: string) => {
        if (server.signGate) await server.signGate
        if (server.signError) return { data: null, error: server.signError }
        server.signed.push(path)
        return { data: { signedUrl: `https://stack/sign/${path}?token=${server.signed.length}` }, error: null }
      },
    }),
  },
  functions: {
    invoke: async (_name: string, options: { body: Record<string, unknown> }) => {
      server.gifCalls.push(options.body)
      return server.gifAnswer
    },
  },
}

const device = new Map<string, string>()
const localStorageStub = {
  getItem: (k: string) => device.get(k) ?? null,
  setItem: (k: string, v: string) => void device.set(k, v),
  removeItem: (k: string) => void device.delete(k),
  key: (i: number) => [...device.keys()][i] ?? null,
  get length() {
    return device.size
  },
}

let objectUrlSequence = 0
async function store() {
  vi.stubGlobal('useBackend', () => backend)
  vi.stubGlobal('useOnline', () => readonly(online))
  vi.stubGlobal('isOnline', () => online.value)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }))
  vi.stubGlobal('localStorage', localStorageStub)
  vi.stubGlobal('window', {})
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: (blob: Blob) => {
      server.previews.push(blob)
      return `blob:copy-${++objectUrlSequence}`
    },
    revokeObjectURL: (url: string) => void server.revoked.push(url),
  }))
  setActivePinia(createPinia())
  const { useNotesStore } = await import('~/stores/notes')
  const notes = useNotesStore()
  expect(await notes.loadPage('book-1')).toBeNull()
  return notes
}

async function mediaStore() {
  const notes = await store()
  await notes.openThread(ROOM, CH)
  return notes
}
const pickedPhoto = () => new Blob(['original png'], { type: 'image/png' })
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}
const shown = (notes: Awaited<ReturnType<typeof store>>) => notes.messagesOf(ROOM, CH).map((m) => m.id)
const asked = () => server.calls.filter((c) => c.fn === 'note_messages').map((c) => c.args)

beforeEach(() => {
  server.rows = []
  server.calls = []
  server.uploads = []
  server.previews = []
  server.revoked = []
  server.signed = []
  server.gifCalls = []
  server.uploadError = null
  server.uploadReject = false
  server.signError = null
  server.signGate = null
  server.postError = null
  server.gifAnswer = { data: { items: [], next: null }, error: null }
  server.prepared = new Blob(['prepared jpeg'], { type: 'image/jpeg' })
  server.uploadGate = null
  objectUrlSequence = 0
  preparePhotoMock.mockReset()
  preparePhotoMock.mockImplementation(async () => ({ blob: server.prepared, width: 1600, height: 1200, kind: 'image' }))
  device.clear()
  online.value = true
  session.member = { id: ME, email: 'ida@test', name: 'Ida' }
})

describe('paging a chapter whose notes share one instant', () => {
  it('asks for each older page with the oldest stored note’s createdAt and id, and loses none of 130', async () => {
    server.rows = Array.from({ length: 130 }, (_, i) => ({ id: pad(i + 1), createdAt: INSTANT }))
    const notes = await store()
    expect(await notes.openThread(ROOM, CH)).toBeNull()
    expect(shown(notes)).toHaveLength(50)
    expect(await notes.loadOlder(ROOM, CH)).toBeNull()
    expect(await notes.loadOlder(ROOM, CH)).toBeNull()

    const ids = shown(notes)
    expect(ids).toHaveLength(130)
    expect(new Set(ids).size).toBe(130)
    // The thread reads in the database's order, oldest first: the instant, then the id.
    expect(ids).toEqual(server.rows.map((r) => r.id).sort())
    expect(notes.threads[`${ROOM}#${CH}`]?.more).toBe(false)

    const [first, second, third] = asked()
    // The first page asks for what it always did: no cursor, so no p_before_id for a database that has not got it yet.
    expect(first).toEqual({ p_room: ROOM, p_section: CH, p_before: null, p_limit: 50 })
    expect(second).toEqual({ p_room: ROOM, p_section: CH, p_before: INSTANT, p_limit: 50, p_before_id: pad(81) })
    expect(third).toEqual({ p_room: ROOM, p_section: CH, p_before: INSTANT, p_limit: 50, p_before_id: pad(31) })
  })

  it('keeps the notes she paged back to when the thread is read again, ties at the edge included', async () => {
    server.rows = Array.from({ length: 130 }, (_, i) => ({ id: pad(i + 1), createdAt: INSTANT }))
    const notes = await store()
    await notes.openThread(ROOM, CH)
    await notes.loadOlder(ROOM, CH)
    await notes.loadOlder(ROOM, CH)
    expect(shown(notes)).toHaveLength(130)
    expect(await notes.refresh('book-1', CH)).toBeNull()
    await settle()
    expect(shown(notes)).toHaveLength(130)
  })

  it('drops a note the database no longer shows her when the newest page is read again, and keeps those older than the page', async () => {
    server.rows = Array.from({ length: 70 }, (_, i) => ({ id: pad(i + 1), createdAt: i < 40 ? '2026-11-01T09:00:00+00:00' : INSTANT }))
    const notes = await store()
    await notes.openThread(ROOM, CH)
    await notes.loadOlder(ROOM, CH)
    expect(shown(notes)).toHaveLength(70)
    // Narrowed by its author since: hidden from her now (inside the newest page).
    server.rows = server.rows.filter((r) => r.id !== pad(65))
    await notes.refresh('book-1', CH)
    await settle()
    expect(shown(notes)).toHaveLength(69)
    expect(shown(notes)).not.toContain(pad(65))
  })

  it('does not ask for a page before it has a note, nor when there is no more', async () => {
    server.rows = Array.from({ length: 3 }, (_, i) => ({ id: pad(i + 1), createdAt: INSTANT }))
    const notes = await store()
    await notes.openThread(ROOM, CH)
    expect(notes.threads[`${ROOM}#${CH}`]?.more).toBe(false)
    const before = asked().length
    await notes.loadOlder(ROOM, CH)
    expect(asked()).toHaveLength(before)
  })
})


describe('photo and GIF sends', () => {
  it('prepares a picked file before the optimistic bubble, uploads only that JPEG and posts its shape and spoiler', async () => {
    let release!: () => void
    server.uploadGate = new Promise<void>((resolve) => { release = resolve })
    const notes = await mediaStore()
    const original = pickedPhoto()
    const sent = await notes.sendPhoto(ROOM, CH, original, 'friends', { spoiler: true })
    expect(sent.ok).toBe(true)
    const clientId = sent.ok ? sent.clientId : ''
    const path = notePhotoPath(ME, ROOM, clientId, 'image/jpeg')
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({
      clientId, kind: 'photo', state: 'sending', spoiler: true,
      media: { kind: 'image', path, width: 1600, height: 1200 },
    })
    expect(notes.previewOf(clientId)).toBe('blob:copy-1')
    expect(server.previews).toEqual([server.prepared])
    expect(server.uploads).toHaveLength(0)

    release()
    await settle()
    expect(server.uploads).toHaveLength(1)
    const upload = must(server.uploads[0])
    expect(upload).toMatchObject({ bucket: NOTE_PHOTO_BUCKET, path, type: 'image/jpeg' })
    expect(upload.blob.type).toBe('image/jpeg')
    expect(await upload.blob.text()).toBe(await server.prepared?.text())
    expect(upload.blob).not.toBe(original)
    expect(server.calls.find((c) => c.fn === 'post_note_photo')?.args).toEqual({
      p_room: ROOM,
      p_section: CH,
      p_client_id: clientId,
      p_object: path,
      p_mime: 'image/jpeg',
      p_width: 1600,
      p_height: 1200,
      p_reply_to: null,
      p_visibility: 'friends',
      p_spoiler: true,
    })
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({ clientId, kind: 'photo', state: 'sent', spoiler: true })
  })

  it.each([
    ['type', 'photo_type'],
    ['too_large', 'photo_large'],
    ['unreadable', 'photo_invalid'],
  ] as const)('returns %s before a bubble, upload or queue job exists', async (reason, code) => {
    preparePhotoMock.mockImplementation(() => { throw new PhotoError(reason) })
    const notes = await mediaStore()
    const calls = server.calls.length
    expect(await notes.sendPhoto(ROOM, CH, pickedPhoto(), 'friends')).toEqual({ ok: false, error: code })
    expect(notes.messagesOf(ROOM, CH)).toHaveLength(0)
    expect(server.uploads).toHaveLength(0)
    expect(server.calls).toHaveLength(calls)
    expect(device.size).toBe(0)
  })

  it('keeps the prepared copy for offline retry, and discard removes the bubble and revokes its preview', async () => {
    const notes = await mediaStore()
    online.value = false
    const sent = await notes.sendPhoto(ROOM, CH, pickedPhoto(), 'private', { spoiler: true })
    const clientId = sent.ok ? sent.clientId : ''
    await settle()
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({ clientId, state: 'failed', error: 'offline', spoiler: true })
    expect(server.uploads).toHaveLength(0)
    expect(server.calls.filter((c) => c.fn === 'post_note_photo')).toHaveLength(0)

    online.value = true
    await notes.retry(ROOM, CH, clientId)
    await settle()
    expect(server.uploads).toHaveLength(1)
    expect(await server.uploads[0]?.blob.text()).toBe(await server.prepared?.text())
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({ clientId, state: 'sent', kind: 'photo' })

    online.value = false
    const discarded = await notes.sendPhoto(ROOM, CH, pickedPhoto(), 'friends')
    const discardedId = discarded.ok ? discarded.clientId : ''
    await settle()
    expect(notes.messagesOf(ROOM, CH).find((m) => m.clientId === discardedId)).toMatchObject({ state: 'failed', error: 'offline' })
    notes.discard(ROOM, CH, discardedId)
    expect(notes.messagesOf(ROOM, CH).some((m) => m.clientId === discardedId)).toBe(false)
    expect(notes.previewOf(discardedId)).toBeNull()
    expect(server.revoked).toContain('blob:copy-2')
    expect(server.uploads).toHaveLength(1)
    expect(PHOTO_QUEUE_MAX_AGE_MS).toBe(4 * 60 * 60 * 1000)
  })

  it('keeps a dropped photo upload retryable and sends it on retry', async () => {
    const notes = await mediaStore()
    server.uploadReject = true
    const sent = await notes.sendPhoto(ROOM, CH, pickedPhoto(), 'friends')
    const clientId = sent.ok ? sent.clientId : ''
    await settle()
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({ clientId, kind: 'photo', state: 'failed', error: 'offline' })
    expect(server.uploads).toHaveLength(0)
    expect(server.calls.filter((c) => c.fn === 'post_note_photo')).toHaveLength(0)

    server.uploadReject = false
    await notes.retry(ROOM, CH, clientId)
    await settle()
    expect(server.uploads).toHaveLength(1)
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({ clientId, state: 'sent', kind: 'photo' })
  })

  it('coalesces photo signing per object and marks the bubble unavailable when signing fails', async () => {
    const notes = await mediaStore()
    const sent = await notes.sendPhoto(ROOM, CH, pickedPhoto(), 'friends')
    const clientId = sent.ok ? sent.clientId : ''
    await settle()
    const path = notePhotoPath(ME, ROOM, clientId, 'image/jpeg')

    let release!: () => void
    server.signGate = new Promise<void>((resolve) => { release = resolve })
    const first = notes.signPhoto(ROOM, CH, path)
    const second = notes.signPhoto(ROOM, CH, path)
    release()
    await Promise.all([first, second])
    server.signGate = null
    expect(server.signed.filter((p) => p === path)).toHaveLength(1)
    expect(notes.messagesOf(ROOM, CH)[0]?.media).toMatchObject({ url: `https://stack/sign/${path}?token=1` })

    const failed = await notes.sendPhoto(ROOM, CH, pickedPhoto(), 'friends')
    const failedId = failed.ok ? failed.clientId : ''
    await settle()
    const failedPath = notePhotoPath(ME, ROOM, failedId, 'image/jpeg')
    server.signError = { message: 'gone' }
    const answer = await notes.signPhoto(ROOM, CH, failedPath)
    expect(answer.error).not.toBeNull()
    expect(notes.messagesOf(ROOM, CH).find((m) => m.clientId === failedId)?.media).toMatchObject({ url: null, unavailable: true })
  })

  it('sends a GIF with its spoiler and refuses a bad URL or dimensions before the wire', async () => {
    const notes = await mediaStore()
    const gif = { url: 'https://static2.klipy.com/a/b+c.webp?q=1&r=2', width: 480, height: 360 }
    const sent = await notes.sendGif(ROOM, CH, gif, 'friends', { spoiler: true })
    expect(sent.ok).toBe(true)
    const clientId = sent.ok ? sent.clientId : ''
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({ clientId, kind: 'gif', spoiler: true, media: { kind: 'gif', url: gif.url } })
    await settle()
    expect(server.calls.find((c) => c.fn === 'post_note_gif')?.args).toEqual({
      p_room: ROOM,
      p_section: CH,
      p_client_id: clientId,
      p_gif: gif,
      p_reply_to: null,
      p_visibility: 'friends',
      p_spoiler: true,
    })
    expect(notes.messagesOf(ROOM, CH)[0]).toMatchObject({ clientId, state: 'sent', kind: 'gif' })

    const calls = server.calls.length
    expect(await notes.sendGif(ROOM, CH, { ...gif, url: 'https://evil.com/x.webp' }, 'friends')).toEqual({ ok: false, error: 'gif_invalid' })
    expect(await notes.sendGif(ROOM, CH, { ...gif, width: 100000 }, 'friends')).toEqual({ ok: false, error: 'gif_invalid' })
    expect(server.calls).toHaveLength(calls)
    expect(notes.messagesOf(ROOM, CH)).toHaveLength(1)
  })

  it('forwards the app locale through the store and hands back provider codes', async () => {
    const notes = await mediaStore()
    server.gifAnswer = { data: { items: [], next: 2 }, error: null }
    expect(await notes.searchGifs(' cats ', 2, 'lesen', 'en')).toEqual({ data: { items: [], next: 2 }, error: null })
    expect(server.gifCalls[0]).toEqual({ q: 'cats', page: 2, feed: 'lesen', locale: 'us' })
    server.gifAnswer = { data: { error: 'not_configured' }, error: null }
    expect(await notes.searchGifs('', 1, 'trending', 'de')).toEqual({ data: null, error: 'gif_unavailable' })
    expect(server.gifCalls[1]).toEqual({ q: '', page: 1, feed: 'trending', locale: 'de' })
    online.value = false
    expect(await notes.searchGifs('cats', 1, 'trending', 'en')).toEqual({ data: null, error: 'offline' })
    expect(server.gifCalls).toHaveLength(2)
  })

  it('drops a preparation that finishes after the member changed, without a bubble or upload', async () => {
    let finish!: () => void
    preparePhotoMock.mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve({ blob: server.prepared, width: 1600, height: 1200, kind: 'image' })
    }))
    const notes = await mediaStore()
    const pending = notes.sendPhoto(ROOM, CH, pickedPhoto(), 'friends')
    session.member = { id: 'someone-else', email: 'other@test', name: 'Other' }
    await settle()
    finish()
    expect(await pending).toEqual({ ok: false, error: 'not_signed_in' })
    expect(notes.messagesOf(ROOM, CH)).toHaveLength(0)
    expect(server.uploads).toHaveLength(0)
  })

  it('creates a note client id from getRandomValues when native crypto.randomUUID is missing', async () => {
    const notes = await mediaStore()
    const native = globalThis.crypto
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array) => {
        bytes.set(Array.from(bytes, (_, i) => i))
        return bytes
      },
    })
    try {
      const sent = await notes.send(ROOM, CH, 'From an insecure preview', 'friends')
      expect(sent.ok).toBe(true)
      const clientId = sent.ok ? sent.clientId : ''
      expect(clientId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(notes.messagesOf(ROOM, CH).some((m) => m.clientId === clientId)).toBe(true)
    } finally {
      vi.stubGlobal('crypto', native)
    }
  })
})
