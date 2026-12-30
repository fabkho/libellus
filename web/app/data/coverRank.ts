/**
 * Which cover wins when several sources have one for the same work: ONE rule, for the import's cover fill and (later)
 * the edition picker, the scan and the catalogue check. Owner decision: the work's ebook is a first-class route
 * (APIs know ebooks best, publisher ebook covers are usually the print cover), so the work's ebook edition cover
 * beats another print edition's.
 *
 *   exact       the very edition: its Apple artwork, Open Library's cover for its ISBN
 *   hardcover   Hardcover's export image for her edition (zip `coverHint`: docs/covers.md), before other editions' covers
 *   ebook       the same work's ebook edition (Apple Books, row's storefront first, then the other)
 *   sameWork    another edition of the same work (Open Library work cover, sibling print edition)
 *   goodreads   Goodreads' own cover (last resort, flagged: docs/covers.md); placeholder: cloth cover UiCover (cover_url stays null)
 *
 * A cover that is not `exact` is lent (`coverFrom`): the Book and the entry keep
 * their own edition facts, and a better cover replaces a lent one.
 * Framework-free; no I/O.
 */
/**
 * The one-line off switch of the last-resort Goodreads cover source (docs/covers.md, "Goodreads, the last
 * resort"): a Goodreads file's rows without a cover, and the import preview's manual "find a cover", ask the
 * `goodreads-rating` function for the book's cover at Goodreads' image host and link it (never copied).
 * Goodreads' API was retired in 2020 and its terms forbid automated access: the endpoint the function uses is
 * unofficial, an owner-accepted risk. `false`: no stage, no button, not one call; every other cover is as it was.
 */
export const GOODREADS_COVERS = true

export type CoverKind = 'exact' | 'hardcover' | 'ebook' | 'sameWork' | 'goodreads' | 'placeholder'

/** Best first. */
export const COVER_KINDS: readonly CoverKind[] = ['exact', 'hardcover', 'ebook', 'sameWork', 'goodreads', 'placeholder']

/** Pixel height each source's cover has once asked for large (docs/covers.md): the tie-break inside one kind. */
export const COVER_HEIGHT = { apple: 900, openlibrary: 500, goodreads: 500, hardcover: 500, google: 128 } as const

export function kindRank(kind: CoverKind): number {
  return COVER_KINDS.indexOf(kind)
}

/** The better of two kinds (the first on a tie: a cover found stays). */
export function betterCover(a: CoverKind, b: CoverKind): CoverKind {
  return kindRank(b) < kindRank(a) ? b : a
}

/** What the fill's source says about the kind of cover it found. */
export function coverKindOf(source: 'sibling' | 'openlibrary' | 'work' | 'search' | 'goodreads' | 'hardcover', url: string): CoverKind {
  if (source === 'openlibrary') return 'exact'
  if (source === 'hardcover') return 'hardcover'
  if (source === 'goodreads') return 'goodreads'
  // Apple's catalogue is ebooks: a sibling or a search hit there is the work's ebook.
  if (/mzstatic\.com\//.test(url)) return 'ebook'
  return 'sameWork'
}

/** Only an `exact` cover is the Book's own; any other is lent and open to replacement. */
export const isLent = (kind: CoverKind): boolean => kind !== 'exact' && kind !== 'placeholder'
