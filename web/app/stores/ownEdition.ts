import { defineStore } from 'pinia'
import { formatOf, isbnParts, type Book, type BookFormat, type BookSnapshot } from '~/data/books'
import { createCatalogueSearch } from '~/data/catalogueSearch'
import { createDnb } from '~/data/dnb'
import { createGoogleBooks } from '~/data/googleBooks'
import { createEditions, type Editions } from '~/data/editions'
import { isAbort } from '~/data/fetching'
import type { LibraryEntry, LibraryErrorCode } from '~/data/library'
import {
  newOwnEditionDraft,
  ownEditionSnapshot,
  validateOwnEdition,
  type OwnEditionDraft,
  type OwnEditionField,
} from '~/data/ownEdition'
import { useEditionStore } from '~/stores/edition'
import { useSessionStore } from '~/stores/session'

/**
 * "My edition isn't listed" (Change edition on the Book page; the import has no choose-edition step, the job takes its own):
 * the step after the list of editions. She types (or scans) her copy's ISBN and
 * every source is asked for it (data/editions.ts, `lookupIsbn`); the edition
 * found is shown with its facts and taken with "Use this edition". When no
 * source knows it, she makes her own edition (data/ownEdition.ts): its title,
 * author, format, and its year, publisher, pages, language and cover if she
 * likes. Title and author start as the current Book's; blank keeps them.
 *
 * Taking it changes the entry to it (stores/edition.ts, with the format she said).
 */
export type OwnEditionTarget = { kind: 'entry'; entry: LibraryEntry }

/** isbn: typing or looking up · found: an edition the sources know · own: her own edition's form. */
export type OwnEditionStep = 'isbn' | 'found' | 'own'

export const useOwnEditionStore = defineStore('ownEdition', () => {
  const backend = useBackend()
  const edition = useEditionStore()
  const session = useSessionStore()

  const searchLanguages = useSearchLanguages()
  let source: Editions | null = null
  let sourceLanguage = ''
  function repository(): Editions {
    const languages = searchLanguages()
    if (sourceLanguage !== languages[0]) source = null
    sourceLanguage = languages[0] ?? ''
    source ??= createEditions({
      fetch: (url, init) => fetch(url, init),
      languages,
      catalogue: backend ? createCatalogueSearch(backend) : undefined,
      // German editions Apple Books and Open Library do not know (the library's data, CC0).
      dnb: backend ? createDnb(backend, { online: () => isOnline() }) : undefined,
      google: backend ? createGoogleBooks(backend, { online: () => isOnline() }) : undefined,
    })
    return source
  }

  /** What the sheet is about; null while it is closed. */
  const target = ref<OwnEditionTarget | null>(null)
  const step = ref<OwnEditionStep>('isbn')
  const isbn = ref('')
  /** The ISBN as typed is no ISBN (its length or its check digit). */
  const isbnInvalid = ref(false)
  const looking = ref(false)
  /** No source knows the ISBN she looked up. */
  const notFound = ref(false)
  /** Neither Apple nor OpenLibrary answered: whether they know it cannot be told. */
  const lookFailed = ref(false)
  /** The edition with her ISBN. */
  const found = ref<Book | BookSnapshot | null>(null)
  /** The format she says the found edition is; null: its own (`foundFormat`). */
  const format = ref<BookFormat | null>(null)
  const draft = reactive<OwnEditionDraft>(newOwnEditionDraft({ title: '', authors: [], language: null }))
  const invalid = reactive<Partial<Record<OwnEditionField, true>>>({})
  const busy = ref(false)
  const error = ref<LibraryErrorCode | null>(null)

  let asking: AbortController | null = null

  /** The Book whose edition she is looking for: the entry's. */
  const book = computed<BookSnapshot | null>(() => target.value?.entry.book ?? null)

  /** The found edition's format as the sheet shows it: what she said, else what its source said. */
  const foundFormat = computed<BookFormat | null>(() => format.value ?? (found.value ? formatOf(found.value) : null))

  function cancel() {
    asking?.abort()
    asking = null
    looking.value = false
  }

  function clearInvalid() {
    for (const field of Object.keys(invalid) as OwnEditionField[]) Reflect.deleteProperty(invalid, field)
  }

  function open(next: OwnEditionTarget) {
    cancel()
    target.value = next
    step.value = 'isbn'
    isbn.value = ''
    isbnInvalid.value = false
    notFound.value = false
    lookFailed.value = false
    found.value = null
    format.value = null
    Object.assign(draft, newOwnEditionDraft(next.entry.book))
    clearInvalid()
    error.value = null
  }

  function close() {
    if (busy.value) return
    cancel()
    target.value = null
  }

  // Typing again clears what the last lookup said.
  watch(isbn, () => {
    isbnInvalid.value = false
    notFound.value = false
    lookFailed.value = false
  })
  watch(
    () => ({ ...draft }),
    (now, before) => {
      for (const field of Object.keys(invalid) as OwnEditionField[]) if (now[field] !== before[field]) Reflect.deleteProperty(invalid, field)
      error.value = null
    },
  )

  /** Looks the ISBN up in every source (a scanned one comes in as `scanned`). */
  async function lookup(scanned?: string) {
    if (scanned !== undefined) isbn.value = scanned
    const book_ = book.value
    const parts = isbnParts(isbn.value)
    if (!book_ || busy.value) return
    if (!parts) {
      isbnInvalid.value = true
      return
    }
    cancel()
    const controller = new AbortController()
    asking = controller
    looking.value = true
    notFound.value = false
    lookFailed.value = false
    try {
      const outcome = await repository().lookupIsbn(book_, parts.isbn13, { signal: controller.signal })
      if (asking !== controller) return
      if (outcome.edition) {
        found.value = outcome.edition
        format.value = null
        error.value = null
        step.value = 'found'
      } else if (outcome.failed) lookFailed.value = true
      else notFound.value = true
    } catch (thrown) {
      if (isAbort(thrown)) return
      if (asking === controller) lookFailed.value = true
    } finally {
      if (asking === controller) {
        asking = null
        looking.value = false
      }
    }
  }

  /** Back from the found edition (or her form) to the ISBN. */
  function back() {
    if (busy.value) return
    cancel()
    step.value = 'isbn'
    error.value = null
  }

  /** Her own edition's form, with the ISBN she typed when it is one. */
  function startOwn() {
    if (busy.value) return
    cancel()
    if (isbnParts(isbn.value) && !draft.isbn) draft.isbn = isbn.value.trim()
    clearInvalid()
    error.value = null
    step.value = 'own'
  }

  function chooseFormat(value: BookFormat) {
    if (busy.value) return
    format.value = value
    error.value = null
  }

  function chooseDraftFormat(value: BookFormat) {
    if (busy.value) return
    draft.format = value
  }

  /**
   * Takes the found edition: the entry changes to it with the format she said
   * (the edition it already has: only her format is saved).
   */
  async function useFound(): Promise<LibraryEntry | null> {
    const now = target.value
    const picked = found.value
    if (!now || !picked || busy.value) return null
    busy.value = true
    error.value = null
    try {
      const same = 'id' in picked && picked.id === now.entry.book.id
      const changed = same
        ? await edition.setFormat(now.entry, format.value ?? formatOf(picked, now.entry.formatOverride))
        : await edition.changeTo(now.entry, picked, format.value)
      if (!changed) {
        error.value = edition.error ?? 'unknown'
        return null
      }
      target.value = null
      return changed
    } finally {
      busy.value = false
    }
  }

  /**
   * Makes her own edition from the form: the entry moves to it. What is wrong
   * is marked and nothing is sent. Returns the entry, or null.
   */
  async function saveOwn(): Promise<LibraryEntry | null> {
    const now = target.value
    if (!now || busy.value) return null
    clearInvalid()
    const wrong = validateOwnEdition(draft, new Date().getFullYear())
    if (Object.keys(wrong).length) {
      Object.assign(invalid, wrong)
      return null
    }
    const snapshot = ownEditionSnapshot(draft)
    busy.value = true
    error.value = null
    try {
      const changed = await edition.useOwn(now.entry, snapshot)
      if (!changed) {
        error.value = edition.error ?? 'unknown'
        return null
      }
      target.value = null
      return changed
    } finally {
      busy.value = false
    }
  }

  function reset() {
    cancel()
    target.value = null
  }

  watch(
    () => session.member?.id,
    (now, before) => {
      if (now !== before) reset()
    },
  )

  return {
    target,
    step,
    isbn,
    isbnInvalid,
    looking,
    notFound,
    lookFailed,
    found,
    format,
    foundFormat,
    draft,
    invalid,
    busy,
    error,
    book,
    open,
    close,
    lookup,
    back,
    startOwn,
    chooseFormat,
    chooseDraftFormat,
    useFound,
    saveOwn,
    reset,
  }
})
