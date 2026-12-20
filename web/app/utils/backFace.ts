/**
 * The pure rules for a Book's drawn back cover, shared by the book page's hero flip
 * (`components/book/BackCover.vue`) and the member shelf's library document
 * (`data/memberShelf.ts`, `dressed`): the same quotes, genre, ISBN, colour-free blurb and
 * back-only description cleanup, so the two backs cannot drift apart.
 *
 * No model, no network: everything comes from the Book the app already has.
 */
import { isbn10To13, isValidIsbn10, isValidIsbn13 } from '../data/books'
import { quotesOfDescription, parseQuoteLine, type BackQuote } from './backQuotes'

/** A Book's fields the back needs; a Catalogue Book, a shelf Book and a library Book all fit. */
export type BackFaceBook = {
  title: string
  authors?: readonly string[] | null
  isbn13?: string | null
  isbn10?: string | null
  publisher?: string | null
  description?: string | null
}

export type BackFaceOptions = {
  /** The resolved description (page/library copy), when the caller has one beyond `book.description`. */
  description?: string | null
  /** The primary genre label, already resolved from the genres store or shelf Book. */
  genre?: string | null
  /** Quotes the library file carries; when present they take precedence over extraction. */
  quotes?: readonly BackQuote[] | null
}

export type BackFaceFields = {
  title: string
  author: string | null
  isbn13: string | null
  publisher: string | null
  description: string | null
  quotes: BackQuote[]
  genre: string | null
}

/** The back blurb is a printed excerpt, not the whole About text: cap at a sentence boundary. */
export const MAX_BACK_DESCRIPTION = 1000

/** Trim, keep only a valid ISBN-13, else derive one from a valid ISBN-10. */
export function backIsbn13(book: Pick<BackFaceBook, 'isbn13' | 'isbn10'>): string | null {
  const compact = (value: string | null | undefined) => (value ?? '').replace(/[\s-]/g, '').toUpperCase()
  const isbn13 = compact(book.isbn13)
  if (isValidIsbn13(isbn13)) return isbn13
  const isbn10 = compact(book.isbn10)
  if (isValidIsbn10(isbn10)) return isbn10To13(isbn10)
  return null
}

const namedEntities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  lsquo: '‘',
  rsquo: '’',
}

/** Decode the common named and numeric HTML entities Apple/import blurb text can carry. */
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name) return namedEntities[name.toLowerCase()] ?? whole
    const code = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16)
    if (!Number.isFinite(code) || code < 1 || code > 0x10ffff) return whole
    try {
      return String.fromCodePoint(code)
    } catch {
      return whole
    }
  })
}

/** Strip residual HTML and markdown from a description, without touching ordinary prose. */
function plainMarkup(text: string): string {
  return (
    decodeEntities(
      text
        // Block-level tags become line breaks; <br> too. Other tags are dropped.
        .replace(/<\s*(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, '\n')
        .replace(/<\s*(?:p|div|li|h[1-6]|blockquote)\b[^>]*>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        // Markdown links and images: keep the label text, drop the destination.
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'),
    )
      .split('\n')
      .map((line) =>
        line
          .replace(/^\s*#{1,6}\s+/, '')
          .replace(/^\s*>\s?/, '')
          .replace(/^\s*[-*+]\s+/, '• ')
          .replace(/(\*\*|__)(.+?)\1/g, '$2')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/(\*)([^*\s][^*\n]*?)\1/g, '$2')
          .replace(/[ \t]+/g, ' ')
          .trim(),
      )
      .join('\n')
  )
}

const comparisonKey = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase()

/** Cut to MAX_BACK_DESCRIPTION at the last sentence end before the cap (whitespace fallback). */
function capAtSentence(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, max)
  // Last sentence end (possibly followed by a closing quote/bracket) within the cap.
  let end = -1
  const pattern = /[.!?…](?:["'“”»)\]]+)?(?=\s|$)/g
  for (const match of head.matchAll(pattern)) {
    const at = (match.index ?? 0) + match[0].length
    if (at <= max) end = at
  }
  if (end > 0) return head.slice(0, end).trimEnd()
  const space = head.lastIndexOf(' ')
  return (space > 0 ? head.slice(0, space) : head).trimEnd()
}

/**
 * The back-only blurb: residual HTML/markdown stripped, quote lines already picked out as
 * praise removed (so the back does not print the same quote twice), and long text cut at a
 * sentence boundary to at most MAX_BACK_DESCRIPTION. The About section keeps the full text.
 */
export function cleanBackDescription(description: string | null | undefined, quotes: readonly BackQuote[] = []): string | null {
  if (!description) return null
  const raw = description.replace(/\r\n?/g, '\n')
  if (!raw.trim()) return null
  const quoteKeys = new Set(quotes.map((quote) => comparisonKey(quote.text)))
  const cleaned = plainMarkup(raw)
    .split('\n')
    .filter((line) => {
      if (!line.trim()) return true
      const parsed = parseQuoteLine(line)
      return !(parsed && quoteKeys.has(comparisonKey(parsed.text)))
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!cleaned) return null
  const capped = capAtSentence(cleaned, MAX_BACK_DESCRIPTION).trim()
  return capped || null
}

/**
 * Everything the drawn back needs from a Book, from one mapping (the same rules on the book
 * page and the member shelf). Colour stays with `bookColour` (the caller draws with it).
 */
export function backFaceFields(book: BackFaceBook, options: BackFaceOptions = {}): BackFaceFields {
  const rawDescription = options.description !== undefined ? options.description : book.description
  const supplied = options.quotes?.filter((quote) => quote.text.trim() && quote.source.trim()) ?? []
  const quotes = supplied.length
    ? supplied.map((quote) => ({ text: quote.text.trim(), source: quote.source.trim() }))
    : quotesOfDescription(rawDescription)
  return {
    title: book.title.trim(),
    author: book.authors?.find((name) => name.trim())?.trim() ?? null,
    isbn13: backIsbn13(book),
    publisher: book.publisher?.trim() || null,
    description: cleanBackDescription(rawDescription, quotes),
    quotes,
    genre: options.genre?.trim() || null,
  }
}
