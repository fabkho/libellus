/**
 * Praise quotes a publisher description already carries, picked out by rules alone (no model):
 * a quoted phrase (15–160 characters) on its own line, followed by a dash and its attribution. The
 * same data the Regal back-cover printer takes: only lines that are really in the description,
 * never invented. Used for a Book back when the library file carries no `quotes` of its own.
 *
 * English straight/curly double quotes and German low-high quotes (`„…“`) and guillemets (`«…»`)
 * are read; single quotes are left out (they are too often apostrophes). A quote is kept only
 * when its attribution names a publication or a reviewer role, English or German, and never when
 * it looks like a customer testimonial or prose continuation: fewer quotes is better than ad copy.
 */

export type BackQuote = { text: string; source: string }

const MAX_QUOTES = 2
const MIN_TEXT = 15
const MAX_TEXT = 160
const MAX_SOURCE = 80
/** The catalogue check caps descriptions at this length, so their last line may be cut mid-word. */
const DESCRIPTION_CAP = 10_000

/**
 * A full line: a quoted phrase in one of the accepted quote styles, horizontal whitespace, an
 * em/en dash or spaced hyphen, then its source. `parseQuoteLine` returns its two parts.
 */
const QUOTE_LINES = [
  /^"([^"]{15,160})"[ \t]*(?:—|–|[ \t]+-[ \t]+)[ \t]*(.+)$/,
  /^“([^“”]{15,160})”[ \t]*(?:—|–|[ \t]+-[ \t]+)[ \t]*(.+)$/,
  /^„([^“”„]{15,160})“[ \t]*(?:—|–|[ \t]+-[ \t]+)[ \t]*(.+)$/,
  /^«([^«»]{15,160})»[ \t]*(?:—|–|[ \t]+-[ \t]+)[ \t]*(.+)$/,
] as const

/** A continuation word at the start of an attribution is prose after the quote, not a source. */
const PROSE_START = /^(?:then|and|but|so|yet|when|while|after|before|although|because|though|that|which|dann|und|aber|doch|als|wenn|während|waehrend|nachdem|bevor|obwohl|weil|dass|jedoch|trotzdem|außerdem|ausserdem|deshalb|darum)\b/i

/** A speech verb inside the attribution means a sentence about the quote, not a citation. */
const PROSE_VERB = /\b(?:said|says|asked|replied|whispered|shouted|wrote|writes|sagte|sagt|fragte|fragt|antwortete|flüsterte|rief|schrieb|erzählte|erklärte)\b/i

/** A recognized publication, paper or outlet (English and German). */
const PUBLICATION =
  /\b(?:times|review|journal|press|post|news|paper|magazine|weekly|quarterly|gazette|herald|tribune|chronicle|observer|guardian|independent|telegraph|economist|booklist|kirkus|bookseller|publishers|new yorker|atlantic|paris review|spectator|standard|monde|figaro|spiegel|zeit|faz|frankfurter|allgemeine|süddeutsche|sueddeutsche|welt|nzz|neue zürcher|tagesanzeiger|presse|kurier|kronen|literatur|bücher|buchkultur|deutschlandfunk|deutschlandradio|vogue|elle|esquire|gq|vanity fair|npr|bbc|slate|salon|bookpage|bookreporter|foreword|shelf awareness|common sense media|horn book|locus|buzzfeed|newsweek|forbes|time|washington post|wall street journal|financial)\b/i

/** Or an explicit reviewer attribution: a role, not a bare character or person name. */
const REVIEWER = /\b(?:author|novelist|writer|poet|critic|reviewer|editor|professor|historian|journalist|bestselling|laureate|winner|award-winning|autor|autorin|schriftsteller|schriftstellerin|dichter|dichterin|kritiker|kritikerin|rezensent|rezensentin|herausgeber|herausgeberin|professorin|historikerin|journalistin|preisträger|preisträgerin|gewinner|gewinnerin)\b/i

/**
 * A testimonial source (customer, student, teacher, review site) is advertising copy, not literary
 * praise: it is rejected even when it carries a role word or an outlet-like name.
 */
const TESTIMONIAL =
  /\b(?:student|students|teacher|teachers|educator|educators|parent|parents|user|users|customer|customers|client|clients|subscriber|subscribers|member|members|reader|readers|buyer|buyers|shopper|shoppers|tester|testers|participant|participants|tutor|tutors|homeschool|principal|counselor|supersummary|sparknotes|cliffsnotes|shmoop|gradesaver|litcharts|amazon|goodreads|trustpilot|bookbub|netgalley|app store|google play|audible|storygraph|kobo|barnes\s*&\s*noble|waterstones)\b/i

const trimText = (value: string) => value.replace(/^[\s"'“”‘’«»]+|[\s"'“”‘’«»]+$/g, '').replace(/[.,;:]+$/, '').trim()
const trimSource = (value: string) => value.replace(/^["“”'‘’«»]+|["“”'‘’«»]+$/g, '').trim()

const isKnownAttribution = (source: string) => PUBLICATION.test(source) || REVIEWER.test(source)

/**
 * The quoted phrase and source of one line, before any rules about what counts as praise. Used
 * by `quotesOfDescription` and by the back blurb cleaner (utils/backFace.ts), which drops the
 * quote lines so the back does not print the same praise twice.
 */
export function parseQuoteLine(rawLine: string): BackQuote | null {
  const line = rawLine.trim()
  for (const pattern of QUOTE_LINES) {
    const match = pattern.exec(line)
    if (!match) continue
    const text = trimText(match[1] ?? '')
    const source = trimSource(match[2] ?? '')
    if (!text || !source) continue
    return { text, source }
  }
  return null
}

/**
 * Up to two praise quotes from a plain-text description, or [] when there are none.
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
    const parsed = parseQuoteLine(rawLine)
    if (!parsed) continue
    const { text: quote, source } = parsed
    if (quote.length < MIN_TEXT || quote.length > MAX_TEXT) continue
    if (source.length < 2 || source.length > MAX_SOURCE) continue
    if (!/[A-Za-zÀ-ÿ]/.test(quote) || !/^[A-ZÀ-Ý0-9]/.test(source)) continue
    // A line ending in a sentence, or continuing with prose ("— Then the rest..."), is not a
    // standalone attribution. The whole source must fit within MAX_SOURCE; never clip it.
    if (/[.!?]$/.test(source) || PROSE_START.test(source) || PROSE_VERB.test(source)) continue
    // Testimonials and dialogue are not praise: reject ads and bare character/person names, and
    // require an outlet or a reviewer role.
    if (TESTIMONIAL.test(source)) continue
    if (!isKnownAttribution(source)) continue
    if (quotes.some((known) => known.text === quote && known.source === source)) continue
    quotes.push({ text: quote, source })
  }
  return quotes
}
