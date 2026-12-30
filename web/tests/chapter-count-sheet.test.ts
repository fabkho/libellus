import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { reactive, readonly, ref } from 'vue'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteErrorCode, NotesPage } from '@/data/notes'
import { noteErrorKey } from '@/utils/notes'
import { signUpMember, type TestMember } from './support/member'
import { makeChapters, notesOf, sharedBook, shelveBook, writeNote } from './support/notes'
import { sql } from './support/stack'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * The chapter count sheet (components/notes/ChapterCountSheet.vue): the menu row's sheet, on the real stack — the store and the
 * repository call the function the page's `chapterEdit` names (`set_book_chapter_count` for `'free'`, `owner_set_chapter_count` for
 * `'override'`, supabase/migrations/20261211010000_set_book_chapter_count.sql). What this keeps: the field is prefilled with the count
 * there is and a save that goes through closes the sheet and redraws the page with the list it now has; a note written into a chapter
 * while the sheet is open comes back as `chapter_has_notes`, the sheet stays open and says its sentence; the owner's branch changes the
 * count on a Book that holds notes. The rules behind all three are pgTAP's (supabase/tests/book_notes_rules_test.sql); the store's
 * refusals are tests/notes-chapter-count-db.test.ts's, which this does not repeat.
 */

const online = ref(true)
const session = reactive<{ member: { id: string; email: string; name?: string } | null }>({ member: null })
vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))

const en = JSON.parse(readFileSync(new URL('../i18n/locales/en.json', import.meta.url), 'utf8')) as { notes: { error: Record<string, string> } }

let ida: TestMember
let anna: TestMember
let before: string | null

beforeAll(async () => {
  ;[ida, anna] = await Promise.all([signUpMember(), signUpMember()])
  before = (await sql<{ owner_id: string | null }>('select owner_id from private.instance_owner'))[0]?.owner_id ?? null
})

afterAll(async () => {
  await sql('update private.instance_owner set owner_id = $1', [before])
})

/** A Book both have, its chapters made by Ida (20: a count typed one digit too long). */
async function bookWith(parts: number, noteIn: number | null = null) {
  const snapshot = sharedBook('Corrected Count Sheet')
  const bookId = await shelveBook(ida, snapshot)
  await shelveBook(anna, snapshot)
  const room = await makeChapters(ida, bookId, parts)
  if (noteIn !== null) await writeNote(anna, room, defined(room.chapters.find((c) => c.position === noteIn)).id, 'Anna, in that chapter', 'private')
  return { bookId, room }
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

/** The store over Ida's own client, so every call is the real RPC the sheet makes. */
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

/**
 * The sheet's own part, as the component has it: opened on the page's count, the send the page's `chapterEdit` picks, and the sheet
 * shut only by an answer without an error (a refusal stays open, worded). Everything under it is the real store.
 */
function sheet(page: NotesPage) {
  const state = { open: true, prefilled: defined(page.room).chapterCount, error: null as NoteErrorCode | null }
  const send = async (notes: Awaited<ReturnType<typeof store>>, bookId: string, count: number) => {
    state.error = page.chapterEdit === 'override' ? await notes.ownerSetChapterCount(defined(page.room).id, count) : await notes.setChapterCount(bookId, count)
    if (!state.error) state.open = false
    return state
  }
  return { state, send }
}

beforeEach(() => {
  device.clear()
  online.value = true
})

describe('the chapter count sheet', () => {
  it('is prefilled with the count there is, and a save redraws the page with the list it now has', async () => {
    const { bookId } = await bookWith(20)
    const notes = await store()
    expect(await notes.loadPage(bookId)).toBeNull()
    const page = defined(notes.pageOf(bookId))
    expect(page.chapterEdit).toBe('free')

    const count = sheet(page)
    expect(count.state.prefilled).toBe(20)
    const after = await count.send(notes, bookId, 7)

    expect(after.error).toBeNull()
    expect(after.open).toBe(false)
    // The list on the page is the one read again: seven chapters and *The whole book*, not the twenty the sheet opened on.
    const shown = defined(notes.pageOf(bookId))
    expect(defined(shown.room).chapterCount).toBe(7)
    expect(defined(shown.room).chapters.map((c) => c.kind)).toEqual(['part', 'part', 'part', 'part', 'part', 'part', 'part', 'end'])
  })

  it('stays open with the database’s words when a note lands in a chapter while the sheet is open', async () => {
    const { bookId, room } = await bookWith(20)
    const notes = await store()
    expect(await notes.loadPage(bookId)).toBeNull()
    const count = sheet(defined(notes.pageOf(bookId)))
    expect(defined(notes.pageOf(bookId)).chapterEdit).toBe('free')

    // Somebody writes a note in chapter 12 after the sheet was opened: the gate is the Book's, so the save is refused (down to 7 and
    // up to 25 alike), the sheet stays open and says which refusal it is — `chapter_has_notes`, never `unknown`.
    await writeNote(anna, room, defined(room.chapters.find((c) => c.position === 12)).id, 'Anna, before the save', 'private')
    const after = await count.send(notes, bookId, 7)

    expect(after.error).toBe('chapter_has_notes')
    expect(after.open).toBe(true)
    expect(noteErrorKey(defined(after.error))).toBe('notes.error.chapter_has_notes')
    expect(en.notes.error.chapter_has_notes).toBe('This book already has notes, so its chapter count can’t be changed.')
    // Nothing moved: the page still has the twenty chapters (and *The whole book*) it opened on.
    expect(defined(defined(notes.pageOf(bookId)).room).chapters).toHaveLength(21)
  })

  it('takes the owner’s branch on a Book that holds notes, which no member could change', async () => {
    const { bookId } = await bookWith(12, 3)
    await sql('update private.instance_owner set owner_id = $1', [ida.id])
    const notes = await store()
    expect(await notes.loadPage(bookId)).toBeNull()
    const page = notes.pageOf(bookId)
    // Anna's note closes the member's way in, and the owner's stays open beside it.
    expect(defined(page).chapterEdit).toBe('override')

    const count = sheet(defined(page))
    expect(count.state.prefilled).toBe(12)
    const after = await count.send(notes, bookId, 7)

    expect(after.error).toBeNull()
    expect(after.open).toBe(false)
    // Chapter 3 still holds its note: the count went down to it, not past it.
    expect(defined(defined(notes.pageOf(bookId)).room).chapters).toHaveLength(8)
    expect(defined(defined((await notesOf(ida).page(bookId)).data).room).chapterCount).toBe(7)
  })
})
