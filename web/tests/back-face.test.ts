import { describe, expect, it } from 'vitest'
import { backFaceFields, backIsbn13, cleanBackDescription, MAX_BACK_DESCRIPTION } from '../app/utils/backFace'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

/**
 * The pure back-cover rules shared by the book page's hero flip (`BackCover.vue`) and the
 * member shelf's library document (`data/memberShelf.ts`): one ISBN rule, one blurb cleanup,
 * one quote/genre mapping. Synthetic Books only.
 */

const book = {
  title: 'Piranesi',
  authors: ['Susanna Clarke', 'Second Author'],
  isbn13: '9781635575637',
  isbn10: '163557563X',
  publisher: 'Bloomsbury Publishing',
  description: 'A man lives in a house of infinite halls.\n\nHe keeps a journal.',
}

describe('backIsbn13', () => {
  it('keeps a valid ISBN-13, and derives one from an ISBN-10 when the 13 is missing or invalid', () => {
    expect(backIsbn13(book)).toBe('9781635575637')
    expect(backIsbn13({ isbn13: null, isbn10: '163557563X' })).toBe('9781635575637')
    expect(backIsbn13({ isbn13: '9780000000003', isbn10: '163557563X' })).toBe('9781635575637')
    expect(backIsbn13({ isbn13: null, isbn10: null })).toBeNull()
    expect(backIsbn13({ isbn13: 'nope', isbn10: 'bad' })).toBeNull()
  })
})

describe('cleanBackDescription', () => {
  it('keeps short plain prose and paragraph breaks', () => {
    expect(cleanBackDescription(book.description)).toBe(book.description)
    expect(cleanBackDescription(null)).toBeNull()
    expect(cleanBackDescription('   \n ')).toBeNull()
  })

  it('strips residual HTML tags, entities and markdown formatting', () => {
    const raw = '<p>A <strong>house</strong> of halls &amp; tides.</p><p>Second<br/>line with <em>**emphasis**</em> and [a link](https://example.com).</p>'
    const cleaned = cleanBackDescription(raw)
    expect(cleaned).not.toContain('<')
    expect(cleaned).not.toContain('**')
    expect(cleaned).not.toContain('https://example.com')
    expect(cleaned).toContain('A house of halls & tides.')
    expect(cleaned).toContain('Second')
    expect(cleaned).toContain('emphasis')
  })

  it('turns nested or malformed markup into plain text with no tag fragments left', () => {
    expect(cleanBackDescription('<<script>script>')).toBeNull()
    expect(cleanBackDescription('<scr<script>ipt>alert(1)</scr<script>ipt>')).toBeNull()
    expect(cleanBackDescription('<script>alert(1)</script>Plain <b>text</b>')).toBe('Plain text')
    expect(cleanBackDescription('<p title="a>b">Hello <em>there</em></p>')).toBe('Hello there')
    expect(cleanBackDescription('<p>Unclosed <strong>tag')).toBe('Unclosed tag')
  })

  it('decodes entities first so entity-encoded markup cannot reappear as tags', () => {
    expect(cleanBackDescription('&lt;script&gt;alert(1)&lt;/script&gt;')).toBeNull()
    expect(cleanBackDescription('<p>Tom &amp; Jerry &mdash; 5 &lt; 6 &#x2019;</p>')).toBe('Tom & Jerry — 5 < 6 ’')
  })

  it('removes quote and attribution lines already extracted as praise so they print once', () => {
    const description = '"A luminous, unforgettable book." — The New York Times\n\nThe story of a house.'
    expect(cleanBackDescription(description, [{ text: 'A luminous, unforgettable book', source: 'The New York Times' }])).toBe(
      'The story of a house.',
    )
    // A quote line that was not extracted is still description text.
    expect(cleanBackDescription(description)).toBe(description)
  })

  it('caps long blurbs at a sentence boundary, never mid-word, at most MAX_BACK_DESCRIPTION', () => {
    const sentence = 'The house goes on and on, room after room, without end. '
    const long = sentence.repeat(Math.ceil((MAX_BACK_DESCRIPTION + 400) / sentence.length))
    const cleaned = must(cleanBackDescription(long))
    expect(cleaned.length).toBeLessThanOrEqual(MAX_BACK_DESCRIPTION)
    expect(cleaned.endsWith('end.')).toBe(true)
  })

  it('falls back to a word boundary when there is no sentence end', () => {
    const long = 'word '.repeat(400).trim()
    const cleaned = must(cleanBackDescription(long))
    expect(cleaned.length).toBeLessThanOrEqual(MAX_BACK_DESCRIPTION)
    expect(cleaned.endsWith('word')).toBe(true)
  })
})

describe('backFaceFields', () => {
  it('maps title, first author, ISBN, publisher, genre, cleaned blurb and extracted praise the same way', () => {
    const fields = backFaceFields(
      { ...book, description: '"A luminous, unforgettable book." — The New York Times\n\nThe story of a house.' },
      { genre: ' Science fiction ' },
    )
    expect(fields).toEqual({
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn13: '9781635575637',
      publisher: 'Bloomsbury Publishing',
      description: 'The story of a house.',
      quotes: [{ text: 'A luminous, unforgettable book', source: 'The New York Times' }],
      genre: 'Science fiction',
    })
  })

  it('prefers the resolved description and supplied library quotes when given', () => {
    const fields = backFaceFields(
      { ...book, description: 'Stale list blurb.' },
      {
        description: 'Resolved device blurb.',
        quotes: [{ text: 'A quiet, precise masterpiece', source: 'Le Monde' }],
      },
    )
    expect(fields.description).toBe('Resolved device blurb.')
    expect(fields.quotes).toEqual([{ text: 'A quiet, precise masterpiece', source: 'Le Monde' }])
    expect(fields.genre).toBeNull()
  })

  it('handles a Book with no author, publisher, description or ISBN', () => {
    expect(backFaceFields({ title: ' Bare ', authors: [], description: null })).toEqual({
      title: 'Bare',
      author: null,
      isbn13: null,
      publisher: null,
      description: null,
      quotes: [],
      genre: null,
    })
  })

  it('keeps the extracted praise and no blurb for a quote-only description (hero fallback path)', () => {
    const fields = backFaceFields({ ...book, description: '"A luminous, unforgettable book." — The New York Times' })
    expect(fields.description).toBeNull()
    expect(fields.quotes).toEqual([{ text: 'A luminous, unforgettable book', source: 'The New York Times' }])
  })
})
