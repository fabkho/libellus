import type { BookOpenOrigin, BookPager } from '~/utils/bookSheet'

/** The Book sheet's memory-only Notes handoff: Back from Notes to the remembered origin restores the sheet's scroll; a member, route or non-Back arrival clears it. */
export type BookNotesReturn = {
  memberId: string | null
  /** The exact Notes route entered from the Book sheet (normally its overview). */
  notesPath: string
  /** The Notes page root (`/notes/<book>`), also covering its chapter routes. */
  notesBasePath: string
  originFullPath: string
  href: string
  key: string
  withMember?: string
  origin: BookOpenOrigin
  trigger?: HTMLElement | null
  scroll: number
  /** The pager list context at the time (so Back keeps the list's peeks and swipes). */
  pager?: BookPager
  /** Whether About was expanded at the visit: restored before the scroll lands so the layout matches. */
  aboutExpanded?: boolean
}

let kept: BookNotesReturn | null = null

export function trimBookNotesPath(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

export function bookNotesBasePath(path: string): string | null {
  const match = /^(\/notes\/[^/]+)/.exec(path)
  const base = match?.[1]
  return base ? trimBookNotesPath(base) : null
}

export function rememberBookNotesReturn(visit: BookNotesReturn): void {
  kept = { ...visit, notesPath: trimBookNotesPath(visit.notesPath), originFullPath: trimBookNotesPath(visit.originFullPath) }
}

export function peekBookNotesReturn(): BookNotesReturn | null {
  return kept
}

export function isKeptNotesPath(path: string, keptVisit: BookNotesReturn): boolean {
  const current = trimBookNotesPath(path)
  return current === keptVisit.notesBasePath || current.startsWith(`${keptVisit.notesBasePath}/`)
}

export function clearBookNotesReturn(): void {
  kept = null
}

export function takeBookNotesReturn(): BookNotesReturn | null {
  const visit = kept
  kept = null
  return visit
}
