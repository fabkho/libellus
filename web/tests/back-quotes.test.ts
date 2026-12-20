import { describe, expect, it } from 'vitest'
import { quotesOfDescription } from '../app/utils/backQuotes'

describe('quotes of a description', () => {
  it('picks a quoted line followed by a dash and its source, and keeps the words verbatim', () => {
    expect(quotesOfDescription('"A luminous, unforgettable book." —The New York Times\n\nA story about a house.')).toEqual([
      { text: 'A luminous, unforgettable book', source: 'The New York Times' },
    ])
  })

  it('reads curly quotes, a hyphen with spaces, and two quotes at most', () => {
    const text = [
      '“One of the best novels of the year.” – The Guardian',
      '"An extraordinary achievement." - A Fellow Novelist',
      '"A third line that should not be printed." —Another Paper',
    ].join('\n\n')
    expect(quotesOfDescription(text)).toEqual([
      { text: 'One of the best novels of the year', source: 'The Guardian' },
      { text: 'An extraordinary achievement', source: 'A Fellow Novelist' },
    ])
  })

  it('leaves out a quote without a dash and source, or one too short', () => {
    expect(quotesOfDescription('The author called it "a miraculous feat of storytelling" and moved on.')).toEqual([])
    expect(quotesOfDescription('"Too short." —The Times')).toEqual([])
  })

  it('leaves out a quote that is too long, and returns none without a description', () => {
    expect(quotesOfDescription(`"${'very long sentence '.repeat(12)}" —The Times`)).toEqual([])
    expect(quotesOfDescription(null)).toEqual([])
    expect(quotesOfDescription('')).toEqual([])
  })

  it('does not turn dialogue or a prose continuation into a praise quote', () => {
    expect(quotesOfDescription('The protagonist says "I will never go home again." — Then the rest of the plot begins.')).toEqual([])
    expect(quotesOfDescription('"I will never go home again." — Then the rest of the plot begins.')).toEqual([])
    expect(quotesOfDescription('"A luminous, unforgettable book." — The author went on to write another.')).toEqual([])
  })

  it('rejects dialogue and bare person names as praise sources', () => {
    expect(quotesOfDescription('"I will never go home again." — Elizabeth Bennet')).toEqual([])
    expect(quotesOfDescription('"I will never go home again." — Sarah said quietly')).toEqual([])
    expect(quotesOfDescription('"An extraordinary achievement." — Colm Tóibín, author of Brooklyn')).toEqual([
      { text: 'An extraordinary achievement', source: 'Colm Tóibín, author of Brooklyn' },
    ])
  })

  it('skips the final line when the description hit the upstream length cap', () => {
    const line = '"A luminous, unforgettable book." —The New York Times'
    const text = `${'a'.repeat(10_000 - line.length - 1)}\n${line}`
    expect(text.length).toBe(10_000)
    expect(quotesOfDescription(text)).toEqual([])
  })

  it('rejects an attribution longer than the limit instead of clipping it, and never crosses a line', () => {
    expect(quotesOfDescription(`"A luminous, unforgettable book." —The ${'x'.repeat(78)}`)).toEqual([])
    expect(quotesOfDescription('"A luminous, unforgettable book."\n—The New York Times')).toEqual([])
  })

  it('deduplicates the same quote and handles CRLF and empty lines', () => {
    const one = '"A quiet, precise masterpiece." —Le Monde'
    expect(quotesOfDescription(`${one}\r\n\r\n${one}`)).toEqual([{ text: 'A quiet, precise masterpiece', source: 'Le Monde' }])
  })
})
