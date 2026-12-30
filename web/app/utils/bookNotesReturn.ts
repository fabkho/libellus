import type { BookOpenOrigin } from '~/utils/bookSheet'

/**
 * The Book sheet's handoff through Notes (one session-local visit at a time):
 * capturing where the sheet was before the Notes page opens lets Back from
 * Notes return to the same Book sheet scroll and origin instead of the bare
 * Library/list with the sheet gone. Memory only, never serialized in history,
 * storage or the URL; a member change, a different route or a non-Back arrival
 * clears it.
 */
export interface BookNotesReturn {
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
}

let kept: BookNotesReturn | null = null

export function trimBookNotesPath(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

export function bookNotesBasePath(path: string): string | null {
  const match = /^(\/notes\/[^/]+)/.exec(path)
  return match ? trimBookNotesPath(match[1]!) : null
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
