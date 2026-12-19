/**
 * Praise quotes a publisher description already carries, picked out by rules alone (no model):
 * a quoted phrase (15–160 characters) on its own line, followed by a dash and its attribution. The
 * same data the Regal back-cover printer takes: only lines that are really in the description,
 * never invented. Used for a Book back when the library file carries no `quotes` of its own.
 */

export type BackQuote = { text: string; source: string }

const MAX_QUOTES = 2
const MIN_TEXT = 15
const MAX_TEXT = 160
const MAX_SOURCE = 80
/** The catalogue check caps descriptions at this length, so their last line may be cut mid-word. */
const DESCRIPTION_CAP = 10_000

/** A full line: quoted phrase, horizontal whitespace, an em/en dash or spaced hyphen, then its source. */
const QUOTE_LINE = /^["“]([^"“”]{15,160})["”][ \t]*(?:—|–|[ \t]+-[ \t]+)[ \t]*(.+)$/

/** A continuation word at the start of an attribution is prose after the quote, not a source. */
const PROSE_START = /^(?:then|and|but|so|yet|when|while|after|before|although|because|though|that|which)\b/i

/** A recognized publication, paper or outlet. */
const PUBLICATION =
  /\b(?:times|review|journal|press|post|news|paper|magazine|weekly|quarterly|gazette|herald|tribune|chronicle|observer|guardian|independent|telegraph|economist|booklist|kirkus|bookseller|publishers|new yorker|atlantic|paris review|spectator|standard|monde|figaro|spiegel|zeit|faz|süddeutsche|nzz|vogue|elle|esquire|gq|vanity fair|npr|bbc|slate|salon|bookpage|bookreporter|foreword|shelf awareness|common sense media|horn book|locus|buzzfeed|newsweek|forbes|time|washington post|wall street journal|financial)\b/i

/** Or an explicit reviewer attribution: a role, not a bare character or person name. */
const REVIEWER = /\b(?:author|novelist|writer|poet|critic|reviewer|editor|professor|historian|journalist|bestselling|laureate|winner|award-winning)\b/i

const trimText = (value: string) => value.replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '').replace(/[.,;:]+$/, '').trim()
const trimSource = (value: string) => value.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()

const isKnownAttribution = (source: string) => PUBLICATION.test(source) || REVIEWER.test(source)

/**
 * Up to two praise quotes from a plain-text description, or [] when there are none. Straight and
 * curly double quotes are read; single quotes are left out (they are too often apostrophes).
 */
export function quotesOfDescription(description: string | null | undefined): BackQuote[] {
  const text = (description ?? '').replace(/\r\n?/g, '\n')
  if (text.length < MIN_TEXT) return []
  const lines = text.split('\n')
  // A capped description's final line may be a quote cut mid-attribution: never trust it.
  if (text.length >= DESCRIPTION_CAP) lines.pop()
  const quotes: BackQuote[] = []
  for (const rawLine of lines) {
    if (quotes.length >= MAX_QUOTES) break
    const match = QUOTE_LINE.exec(rawLine.trim())
    if (!match) continue
    const quote = trimText(match[1]!)
    const source = trimSource(match[2]!)
    if (quote.length < MIN_TEXT || quote.length > MAX_TEXT) continue
    if (source.length < 2 || source.length > MAX_SOURCE) continue
    if (!/[A-Za-zÀ-ÿ]/.test(quote) || !/^[A-ZÀ-Ý0-9]/.test(source)) continue
    // A line ending in a sentence, or continuing with prose ("— Then the rest..."), is not a
    // standalone attribution. The whole source must fit within MAX_SOURCE; never clip it.
    if (/[.!?]$/.test(source) || PROSE_START.test(source)) continue
    // Dialogue ("— Elizabeth Bennet", "— Sarah said quietly") is not praise: require an outlet or a
    // reviewer role.
    if (!isKnownAttribution(source)) continue
    if (quotes.some((known) => known.text === quote && known.source === source)) continue
    quotes.push({ text: quote, source })
  }
  return quotes
}
