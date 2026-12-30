/**
 * The pure rules for a Book's drawn back cover, shared by the book page's hero flip
 * (`components/book/BackCover.vue`) and the member shelf's library document
 * (`data/memberShelf.ts`, `dressed`): the same quotes, genre, ISBN, colour-free blurb and
 * back-only description cleanup, so the two backs cannot drift apart.
 *
 * No model, no network: everything comes from the Book the app already has.
 */
import { isbn10To13, isValidIsbn10, isValidIsbn13 } from '../data/books'
import { decodeEntities } from '../data/entities'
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

/** The HTML elements whose open/close marks a line break in a plain-text blurb. */
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'tr', 'section', 'article', 'pre', 'ul', 'ol', 'table'])
/** Elements whose text is code or style, never blurb prose: dropped with the tag. */
const RAW_TEXT_TAGS = new Set(['script', 'style'])
/** ASCII letters start a tag name after `<`; anything else (`< 5`, `<3`) is ordinary text. */
const isTagStart = (ch: string) => {
  const code = ch.charCodeAt(0)
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}
const isPlainSpace = (ch: string) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'
const isQuote = (ch: string) => ch === '"' || ch === "'"

type TagToken = { end: number; name: string; closing: boolean; nestedAt: number | null }

/**
 * Read one tag token by hand (no regex): its name, whether it closes, where its attributes
 * end (`>` outside quotes), and the index of a nested `<` if the markup is malformed
 * (`<scr<script>ipt>`): the caller restarts there and drops the broken prefix.
 */
function readTag(text: string, start: number): TagToken {
  const n = text.length
  let i = start + 1
  let closing = false
  if (text[i] === '/') {
    closing = true
    i++
  }
  let name = ''
  while (i < n) {
    const ch = text.charAt(i)
    if (ch === '>' || ch === '/' || isPlainSpace(ch) || ch === '<') break
    name += ch.toLowerCase()
    i++
  }
  // Attributes: `>` inside quotes does not end the tag, and an unquoted `<` restarts the token.
  let quote = ''
  while (i < n) {
    const ch = text.charAt(i)
    if (quote) {
      if (ch === quote) quote = ''
    } else if (isQuote(ch)) {
      quote = ch
    } else if (ch === '<') {
      return { end: start, name, closing, nestedAt: i }
    } else if (ch === '>') {
      return { end: i + 1, name, closing, nestedAt: null }
    }
    i++
  }
  return { end: n, name, closing, nestedAt: null }
}

/** Skip a `<!…>` declaration or `<?…>` instruction, respecting quoted attribute values. */
function skipDeclaration(text: string, start: number): number {
  const n = text.length
  let i = start
  let quote = ''
  while (i < n) {
    const ch = text.charAt(i)
    if (quote) {
      if (ch === quote) quote = ''
    } else if (isQuote(ch)) quote = ch
    else if (ch === '>') return i + 1
    i++
  }
  return n
}

/** The plain text of HTML-ish input, via a state machine: no regex tag stripping. */
function htmlText(text: string): string {
  const n = text.length
  const lower = text.toLowerCase()
  let out = ''
  let i = 0
  while (i < n) {
    const ch = text.charAt(i)
    if (ch !== '<') {
      out += ch
      i++
      continue
    }
    const next = text[i + 1]
    if (next === undefined) {
      out += '<'
      break
    }
    if (next === '!') {
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4)
        i = end === -1 ? n : end + 3
      } else {
        i = skipDeclaration(text, i + 2)
      }
      continue
    }
    if (next === '?') {
      i = skipDeclaration(text, i + 2)
      continue
    }
    if (next === '/' || isTagStart(next)) {
      const tag = readTag(text, i)
      if (tag.nestedAt !== null) {
        // Malformed nested markup: discard the broken prefix and read the inner `<…>` afresh.
        i = tag.nestedAt
        continue
      }
      i = tag.end
      if (RAW_TEXT_TAGS.has(tag.name)) {
        if (!tag.closing) {
          const close = lower.indexOf(`</${tag.name}`, i)
          i = close === -1 ? n : close
        }
        continue
      }
      if (tag.name === 'br' || BLOCK_TAGS.has(tag.name)) out += '\n'
      continue
    }
    // A lone `<` before a space, digit or another `<` is text (and `<` followed by `<` skips the
    // malformed first mark so the inner markup is read as markup).
    if (next !== '<') out += '<'
    i++
  }
  return out
}

/** Strip residual HTML and markdown from a description, without touching ordinary prose. */
function plainMarkup(text: string): string {
  // Entities first: `&lt;script&gt;` is markup once decoded, so it must meet the tag reader as
  // markup (not be decoded back into tags after stripping). Then a non-regex tokenizer.
  const markup = htmlText(decodeEntities(text))
    // Markdown links and images: keep the label text, drop the destination.
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  return markup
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
