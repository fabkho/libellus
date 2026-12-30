import { createPinia, setActivePinia } from 'pinia'
import { reactive, readonly, ref } from 'vue'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { isRetryableNoteError } from '@/data/notes'
import { signUpMember, type TestMember } from './support/member'
import { makeChapters, notesOf, shelveBook, sharedBook, writeNote } from './support/notes'

/**
 * Correcting a Book's chapter count through the store and the repository, on the real stack (stores/notes.ts →
 * data/notes.ts → `public.set_book_chapter_count`, supabase/migrations/20261211010000_set_book_chapter_count.sql; the
 * rules are pgTAP's, supabase/tests/book_notes_rules_test.sql). What this keeps: the gate is the Book's, so one note
 * anywhere refuses every count change (down and up alike), and a refusal that can never succeed arrives as its code
 * `chapter_has_notes` — never `unknown`, which RETRYABLE_NOTE_ERRORS would retry for ever (the
 * 42501 defect of #639 again) — and a correction that goes through reads the page again, so the list redraws with the
 * chapters there are. The store runs as it does in Nuxt (tests/notes-store.test.ts stands the auto-imports in), the
 * repository answers through real RPCs (tests/notes-db.test.ts).
 */

const online = ref(true)
const session = reactive<{ member: { id: string; email: string; name?: string } | null }>({ member: null })
vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))

let ida: TestMember
let anna: TestMember

beforeAll(async () => {
  ;[ida, anna] = await Promise.all([signUpMember(), signUpMember()])
})

/** A Book both have, its chapters made by Ida (20: a count typed one digit too long), and a note of Anna's in one chapter. */
async function bookWith(parts: number, noteIn: number | null = null) {
  const snapshot = sharedBook('Corrected Count')
  const [idaBook] = await Promise.all([shelveBook(ida, snapshot), shelveBook(anna, snapshot)])
  const made = await makeChapters(ida, idaBook, parts)
  if (noteIn !== null) await writeNote(anna, made, need(made.chapters.find((c) => c.position === noteIn)).id, 'Anna, in that chapter', 'private')
  return idaBook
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

/** The store over Ida's own client, so every call is the real RPC a screen would make. */
async function store() {
  vi.stubGlobal('useBackend', () => ida.client)
  vi.stubGlobal('useOnline', () => readonly(online))
  vi.stubGlobal('isOnline', () => online.value)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }))
  vi.stubGlobal('localStorage', localStorageStub)
  vi.stubGlobal('window', {})
  session.member = { id: ida.id, email: ida.email, name: 'Ida' }
  setActivePinia(createPinia())
  const { useNotesStore } = await import('~/stores/notes')
  return useNotesStore()
}

beforeEach(() => {
  device.clear()
  online.value = true
})

describe('correcting the chapter count', () => {
  it('hands back the refusal as its code and leaves the page as it was', async () => {
    const bookId = await bookWith(12, 10)
    const notes = await store()
    expect(await notes.loadPage(bookId)).toBeNull()

    // Anna's note in chapter 10 (private: Ida cannot even see it) closes the whole Book's count, and it closes it in
    // both directions: 7 takes that chapter, 25 takes none, and 25 is refused just the same.
    const down = await notes.setChapterCount(bookId, 7)
    expect(down).toBe('chapter_has_notes')
    expect(isRetryableNoteError(need(down))).toBe(false)
    expect(await notes.setChapterCount(bookId, 25)).toBe('chapter_has_notes')
    expect(need(need(notes.pageOf(bookId)).room).chapterCount).toBe(12)
    expect(need(need(notes.pageOf(bookId)).room).chapters).toHaveLength(13)
  })

  it('reads the page again on success, so the list redraws; the same count again is no error', async () => {
    const bookId = await bookWith(20)
    const notes = await store()
    expect(await notes.loadPage(bookId)).toBeNull()
    const before = need(need(notes.pageOf(bookId)).room).chapters

    expect(await notes.setChapterCount(bookId, 7)).toBeNull()
    const page = need(notes.pageOf(bookId))
    expect(need(page.room).chapterCount).toBe(7)
    // The redraw comes from the page read again, not from the answer ({chapterCount, was}): the chapters keep their ids.
    expect(need(page.room).chapters.map((c) => c.kind)).toEqual(['part', 'part', 'part', 'part', 'part', 'part', 'part', 'end'])
    expect(need(page.room).chapters.filter((c) => c.kind === 'part').map((c) => c.id)).toEqual(
      before.filter((c) => c.kind === 'part').map((c) => c.id).slice(0, 7),
    )

    // The count that is there: not an error, and the answer says what it was.
    const again = await notesOf(ida).setChapterCount(bookId, 7)
    expect(again.error).toBeNull()
    expect(again.data).toEqual({ chapterCount: 7, was: 7 })
    expect(need(need(notes.pageOf(bookId)).room).chapters).toHaveLength(8)
  })

  it('a room the store has no page for is a refusal that cannot change, not a retry', async () => {
    const bookId = await bookWith(9)
    const notes = await store()
    expect(await notes.loadPage(bookId)).toBeNull()

    // `roomById` only knows the pages it has read, so the owner's call can miss (`stores/notes.ts`): that is `not_found`,
    // never `offline`, which RETRYABLE_NOTE_ERRORS would try again for ever on a condition that will not change.
    const answer = await notes.ownerSetChapterCount('00000000-0000-0000-0000-000000000000', 5)
    expect(answer).toBe('not_found')
    expect(isRetryableNoteError(need(answer))).toBe(false)
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
