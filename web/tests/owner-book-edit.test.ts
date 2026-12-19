import { readFileSync } from 'node:fs'
import { nextTick, reactive, ref, watch } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import {
  buildOwnerBookPayload,
  createOwnerBook,
  normalizeOwnerIsbn,
  ownerBookDraft,
  ownerBookFromRow,
  validateOwnerBookDraft,
  validateOwnerBookPayload,
  type OwnerBookPayload,
  type OwnerBookRow,
} from '@/data/ownerBook'

// Pure repository and form rules, with a stand-in client: no member or book fixture leaves this file.
const row: OwnerBookRow = {
  id: 'b1',
  title: 'A Book',
  authors: ['A. Writer'],
  isbn13: '9780141036144',
  isbn10: '0141036141',
  cover_url: 'https://covers.openlibrary.org/b/id/1-L.jpg',
  cover_thumbhash: 'b2xk',
  cover_dominant: '#112233',
  cover_secondary: '#445566',
  published_year: 2001,
  page_count: 320,
  publisher: 'Old Publisher',
  language: 'en',
}
const book = ownerBookFromRow(row)

function stub(answer: { data?: unknown; error?: { message?: string; code?: string } | null }) {
  const rpc = vi.fn(async () => ({ data: answer.data ?? null, error: answer.error ?? null, status: answer.error ? 400 : 200 }))
  return { rpc, repository: createOwnerBook({ rpc } as never) }
}

describe('ISBN normalization', () => {
  it('accepts ISBN-13 and ISBN-10 with hyphens, spaces and a lower-case x', () => {
    expect(normalizeOwnerIsbn(' 978-0-14-103614-4 ')).toBe('9780141036144')
    expect(normalizeOwnerIsbn('0-14-103614-1')).toBe('0141036141')
    expect(normalizeOwnerIsbn('0-8044-2957-x')).toBe('080442957X')
  })

  it('refuses a wrong check digit or shape', () => {
    expect(normalizeOwnerIsbn('9780141036145')).toBeNull()
    expect(normalizeOwnerIsbn('not-an-isbn')).toBeNull()
  })
})

describe('validation', () => {
  it('accepts a valid draft and blank optional facts', () => {
    expect(validateOwnerBookDraft({ coverUrl: 'https://images.example.test/a.jpg', title: 'Title', year: '2008', pageCount: '400', publisher: 'Publisher', language: 'EN' })).toEqual({})
    expect(validateOwnerBookDraft({ coverUrl: '', title: 'Title', year: '', pageCount: '', publisher: '', language: '' })).toEqual({})
  })

  it('marks each invalid field', () => {
    expect(validateOwnerBookDraft({ coverUrl: 'http://images.example.test/a.jpg', title: ' ', year: '2101', pageCount: '100000', publisher: 'x'.repeat(501), language: 'engl' })).toEqual({
      coverUrl: true,
      title: true,
      year: true,
      pageCount: true,
      publisher: true,
      language: true,
    })
    expect(validateOwnerBookDraft({ ...ownerBookDraft(book), year: '2008.5' }).year).toBe(true)
    expect(validateOwnerBookDraft({ ...ownerBookDraft(book), pageCount: '0' }).pageCount).toBe(true)
  })

  it('checks payload bounds and keeps the cover group together', () => {
    expect(validateOwnerBookPayload({ cover_url: 'https://images.example.test/a.jpg', cover_thumbhash: 'aGFzaA==', cover_dominant: '#aabbcc', cover_secondary: '#ddeeff' })).toEqual({})
    expect(validateOwnerBookPayload({ cover_dominant: '#aabbcc' }).coverUrl).toBe(true)
    expect(validateOwnerBookPayload({ cover_url: 'https://images.example.test/a.jpg', cover_dominant: 'red' }).coverUrl).toBe(true)
    expect(validateOwnerBookPayload({ published_year: 0 }).year).toBe(true)
    expect(validateOwnerBookPayload({ page_count: 100000 }).pageCount).toBe(true)
    expect(validateOwnerBookPayload({ title: ' ' }).title).toBe(true)
    expect(validateOwnerBookPayload({ publisher: '' }).publisher).toBe(true)
    expect(validateOwnerBookPayload({ language: 'e' }).language).toBe(true)
    expect(() => validateOwnerBookPayload({ cover_url: 'https://images.example.test/a.jpg', cover_thumbhash: 42 } as unknown as OwnerBookPayload)).not.toThrow()
  })
})

describe('payload building', () => {
  it('sends nothing for an unchanged draft or blank optional facts', () => {
    expect(buildOwnerBookPayload(book, ownerBookDraft(book))).toEqual({})
    expect(buildOwnerBookPayload(book, { ...ownerBookDraft(book), year: '', pageCount: '', publisher: '', language: '' })).toEqual({})
  })

  it('sends only the facts that changed, trimmed and normalized', () => {
    expect(buildOwnerBookPayload(book, { ...ownerBookDraft(book), title: '  New title  ', year: '2008', pageCount: '400', publisher: ' HarperVoyager ', language: 'DE' })).toEqual({
      title: 'New title',
      published_year: 2008,
      page_count: 400,
      publisher: 'HarperVoyager',
      language: 'de',
    })
    expect(buildOwnerBookPayload(book, { ...ownerBookDraft(book), title: 'New title' })).toEqual({ title: 'New title' })
  })

  it('sends all four cover fields together, including nulls when pixels cannot be read', () => {
    const draft = { ...ownerBookDraft(book), coverUrl: 'https://images.example.test/new.jpg' }
    expect(buildOwnerBookPayload(book, draft, {
      coverUrl: draft.coverUrl,
      coverThumbhash: 'aGFzaA==',
      coverColors: { dominant: '#aabbcc', secondary: '#ddeeff' },
    })).toEqual({
      cover_url: draft.coverUrl,
      cover_thumbhash: 'aGFzaA==',
      cover_dominant: '#aabbcc',
      cover_secondary: '#ddeeff',
    })
    expect(buildOwnerBookPayload(book, draft)).toEqual({
      cover_url: draft.coverUrl,
      cover_thumbhash: null,
      cover_dominant: null,
      cover_secondary: null,
    })
  })
})

describe('the repository, with a stand-in client', () => {
  it('looks up the normalized ISBN and maps the returned row', async () => {
    const { rpc, repository } = stub({ data: [row] })
    expect(await repository.lookup('978-0-14-103614-4')).toEqual({ data: book, error: null })
    expect(rpc).toHaveBeenCalledWith('owner_book_for_isbn', { p_isbn: '9780141036144' })
  })

  it('maps an empty answer and refuses an invalid ISBN without a call', async () => {
    const empty = stub({ data: [] })
    expect(await empty.repository.lookup('9780545010221')).toEqual({ data: null, error: 'book_not_found' })
    const invalid = stub({ data: [row] })
    expect(await invalid.repository.lookup('bad')).toEqual({ data: null, error: 'book_not_found' })
    expect(invalid.rpc).not.toHaveBeenCalled()
  })

  it('maps not_owner and stays offline before any RPC', async () => {
    const refused = stub({ error: { message: 'not_owner', code: '42501' } })
    expect(await refused.repository.lookup('9780141036144')).toEqual({ data: null, error: 'not_owner' })
    const rpc = vi.fn()
    const offline = createOwnerBook({ rpc } as never, { online: () => false })
    expect(await offline.lookup('9780141036144')).toEqual({ data: null, error: 'offline' })
    expect(await offline.update('b1', { title: 'New' })).toEqual({ data: null, error: 'offline' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('updates with exactly the payload sent and maps the updated row', async () => {
    const updated = { ...row, title: 'New title' }
    const { rpc, repository } = stub({ data: [updated] })
    expect(await repository.update('b1', { title: 'New title' })).toEqual({ data: ownerBookFromRow(updated), error: null })
    expect(rpc).toHaveBeenCalledWith('owner_book_update', { p_book_id: 'b1', p_payload: { title: 'New title' } })
  })

  it('maps a missing Book and refuses an invalid payload without a call', async () => {
    const missing = stub({ error: { message: 'book_not_found', code: 'P0002' } })
    expect(await missing.repository.update('b1', { title: 'New' })).toEqual({ data: null, error: 'book_not_found' })
    const invalid = stub({ data: [row] })
    expect(await invalid.repository.update('b1', { title: ' ' })).toEqual({ data: null, error: 'unknown' })
    expect(invalid.rpc).not.toHaveBeenCalled()
  })
})

describe('the owner editor page workflow', () => {
  const page = readFileSync(new URL('../app/pages/profile/book-edit.vue', import.meta.url), 'utf8')
  const fields = [...page.matchAll(/<UiField\b[^>]*>/g)].map((match) => match[0])

  it('disables every input during lookup/save and gives ISBN a text keyboard', () => {
    expect(fields).toHaveLength(7)
    for (const field of fields) expect(field).toContain(':disabled="fieldsBusy"')
    expect(fields.find((field) => field.includes('id="owner-book-isbn"'))).toContain('inputmode="text"')
  })

  it('validates before clearing the old form and confirms only after the prefill flush', () => {
    const lookup = page.slice(page.indexOf('async function lookup()'), page.indexOf('function candidate('))
    expect(lookup.indexOf('normalizeOwnerIsbn')).toBeLessThan(lookup.indexOf('clearForm()'))
    const save = page.slice(page.indexOf('async function save()'), page.indexOf('const errorMessage'))
    expect(save).toMatch(/prefill\(result\.data\)[\s\S]*await nextTick\(\)[\s\S]*saved\.value = true/)
  })

  it('keeps the confirmation for a normalized response, but clears it for newer input', async () => {
    const draft = reactive({ title: '  Owner title  ', language: 'EN' })
    const saved = ref(false)
    watch(draft, () => { saved.value = false })

    Object.assign(draft, { title: 'Owner title', language: 'en' })
    await nextTick()
    saved.value = true
    await nextTick()
    expect(saved.value).toBe(true)

    draft.title = 'Newer input'
    await nextTick()
    expect(saved.value).toBe(false)
  })
})
