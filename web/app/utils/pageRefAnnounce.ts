/**
 * What the preview strip says about a draft's page or line references (docs/plans/page-refs.md, slice 2; components/notes/PageRefStrip.vue).
 *
 * The strip draws a chip the moment a reference is read out of what she types, but a screen reader cannot be spoken to per keystroke:
 * typing `S. 120` would say "page 1", "page 12", "page 120" in three breaths. So the announcement follows two rules, and the first of
 * them is this module's whole job:
 *
 * - **only when the set of references changes.** Not when the draft changes, not when a chip's offsets move, not when the same page is
 *   re-spelled (`S. 120` and `S120` are said alike). The identity of a reference here is the words the chip's `aria-label` says of it —
 *   its kind and its numbers — never its `raw` or its offsets, and the set is a set: `S120 S120` is one reference said once.
 * - **after a pause** (the strip debounces about half a second before calling in here), so a run of keystrokes settles to one
 *   announcement of what the draft finally holds.
 *
 * `pageRefSetChanged` is the decision: pure data in, a boolean out, no i18n and no component — a browser is not needed to test it
 * (tests/page-ref-announce.test.ts). `pageRefNames` turns the set into the words, given the app's `t`: the **same** words
 * `components/notes/PageRef.vue` puts in a chip's `aria-label` ("page 120", "pages 120 to 125", "page 120, line 21"), taken from the same
 * `notes.pageRef.*` keys and no others, so the announcement and the chip can never disagree about what a reference is called. The
 * wording of the announcement's own frame is the caller's (`notes.pageRefStrip.*`); this module says the names only.
 *
 * Pure: plain data in, plain data out (the words come in as a function). No store, no fetch, no component, no import.
 *
 * @see docs/plans/page-refs.md — the slices, and the two rules above.
 */
import type { PageRef, PageRefNumbers } from '~/utils/pageRefs'

/** What the module borrows from i18n: enough of `t` to fill a `notes.pageRef.*` name, and nothing more. */
export type PageRefWords = (key: string, params?: Record<string, string | number>) => string

/** One half of a reference said in words, as PageRef.vue's `half` words it: its range, its `f`/`ff`, or its one number. */
function half(kind: 'page' | 'line', numbers: PageRefNumbers | null, t: PageRefWords): string | null {
  if (!numbers) return null
  if (numbers.to !== null) return t(kind === 'page' ? 'notes.pageRef.pages' : 'notes.pageRef.lines', { from: numbers.from, to: numbers.to })
  if (numbers.next === 'f') return t(kind === 'page' ? 'notes.pageRef.pageNext' : 'notes.pageRef.lineNext', { n: numbers.from })
  if (numbers.next === 'ff') return t(kind === 'page' ? 'notes.pageRef.pageNextMany' : 'notes.pageRef.lineNextMany', { n: numbers.from })
  return t(kind === 'page' ? 'notes.pageRef.page' : 'notes.pageRef.line', { n: numbers.from })
}

/** What a screen reader says of one reference: exactly the chip's `aria-label`, "page 120", "pages 120 to 125", "page 120, line 21". */
function name(ref: PageRef, t: PageRefWords): string {
  const page = half('page', ref.page, t)
  const line = half('line', ref.line, t)
  return page && line ? t('notes.pageRef.pageAndLine', { page, line }) : (page ?? line ?? '')
}

/**
 * The identity of a reference as the announcement sees it: its kind and its numbers, and nothing of how or where it was written.
 * `S. 120`, `S120` and `s. 120` are one identity (they are all said "page 120"); `S. 120f` is another (it is said "and the next"), and
 * `S. 120 Z. 21` is one `page-line`, not the two references `S. 120` and `Z. 21`.
 */
function identity(ref: PageRef): string {
  const numbers = (value: PageRefNumbers | null): string => (value ? `${value.from}.${value.to ?? ''}.${value.next ?? ''}` : '-')
  return `${ref.kind}|${numbers(ref.page)}|${numbers(ref.line)}`
}

/**
 * Whether the set of references changed: whether the announcement has anything new to say. A different order, different offsets or a
 * different spelling of the same words is no change; a reference arriving, leaving or turning into other words (`S. 120f` → `S. 120`)
 * is one.
 */
export function pageRefSetChanged(before: readonly PageRef[], after: readonly PageRef[]): boolean {
  const was = new Set(before.map(identity))
  const now = new Set(after.map(identity))
  if (was.size !== now.size) return true
  for (const key of now) if (!was.has(key)) return true
  return false
}

/**
 * The set's references in words, in the order they stand in the draft, one name per identity (a set is said once however often it is
 * written). What the announcement's frame wraps these in is the caller's own copy.
 */
export function pageRefNames(refs: readonly PageRef[], t: PageRefWords): string[] {
  const said = new Map<string, string>()
  for (const ref of refs) {
    const key = identity(ref)
    if (!said.has(key)) said.set(key, name(ref, t))
  }
  return [...said.values()]
}
