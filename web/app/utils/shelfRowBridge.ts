/**
 * The R2 bridge between Regal's row selection API (R1, fabkho/regal f159dea)
 * and Libellus' owner-gated Book detail sheet (N1, `composables/useBookDetail.ts`).
 *
 * Plain data and structural types only: no Three, no TresJS and no Regal
 * layer import, so this module and the default sheet stay out of the Regal chunks and
 * the adapter can be unit-tested without the private layer. The shapes below
 * mirror R1's `app/utils/row/selection.ts` contract (`RowSelection`, its
 * measure snapshot and invalidation reasons); a Regal build passes them through
 * `shelf/Row.vue` unchanged.
 *
 * The delegate runs synchronously before Regal's own pick, breakout, history or
 * focus. It only consumes an activation for a verified Book target from the
 * row's own authorized source (`MemberShelfBookSheet.targets`) and only while
 * the N1 controller would really open the sheet (owner rollout, phone width,
 * not a standalone Book page). Anything else returns false, keeping Regal's
 * legacy row behaviour for non-owners, wide screens, inaccessible items and
 * rows that did not opt in.
 *
 * A held selection is captured with its measure snapshot before hiding the
 * mesh and freezing the row; the handle travels on `BookOpen.shelf` (the typed
 * contract M1/M2 build on). Release is idempotent and happens when the sheet
 * closes, when opening falls back/ignores, on invalidation, and on unmount.
 */
import type { MemberShelfBookSheet } from '~/data/memberShelf'
import { parseBookTarget } from './bookSheet'
import { previewFromBook, rememberPreview, type BookPreview } from './bookPreview'
import type { CoverColors } from '~/data/books'

export type ShelfRowTrigger = 'pointer' | 'keyboard' | 'host'
export type ShelfRowOrigin = 'canvas' | 'scroller' | 'accessible-list' | 'host'
export type ShelfRowInvalidation = 'context-lost' | 'removed' | 'source-changed' | 'resize' | 'layout' | 'reduced-motion' | 'unmount'
export type ShelfRowUnavailableReason = 'no-webgl' | 'error' | 'context-lost'

/** A box in viewport CSS px (getBoundingClientRect origin, page scroll included). */
export interface ShelfRowRect {
  left: number
  top: number
  width: number
  height: number
}

/** A viewport CSS px point. */
export type ShelfRowPoint = [number, number]

export type ShelfRowFace = 'front' | 'back' | 'spine' | 'fore' | 'head' | 'tail'

/** Projected corners of each face: bottom-left, bottom-right, top-right, top-left as seen from outside. */
export type ShelfRowCorners = Record<ShelfRowFace, [ShelfRowPoint, ShelfRowPoint, ShelfRowPoint, ShelfRowPoint]>

/** The camera's view offset when broken out (null in the card). */
export interface ShelfRowViewOffset {
  fullWidth: number
  fullHeight: number
  x: number
  y: number
  width: number
  height: number
}

/** Plain-data projection of the actual row mesh at measure time; stale after any invalidation. */
export interface ShelfRowSelectionMeasure {
  bookId: string
  face: 'front' | 'back'
  rect: ShelfRowRect
  clip: ShelfRowRect | null
  corners: ShelfRowCorners
  pose: {
    position: [number, number, number]
    quaternion: [number, number, number, number]
    thickness: number
    height: number
    depth: number
  }
  camera: {
    fov: number
    aspect: number
    position: [number, number, number]
    quaternion: [number, number, number, number]
    viewOffset: ShelfRowViewOffset | null
  }
  canvas: {
    rect: ShelfRowRect
    cssWidth: number
    cssHeight: number
    pixelRatio: number
  }
  /** performance.now() at measure time. */
  time: number
}

/** The activation Regal hands its delegate (R1 `RowSelection`, structurally). */
export interface ShelfRowSelection {
  id: string
  /** The row Book's own visible fields (Regal hands its Library Book through unchanged); never private data. */
  book: {
    id: string
    title?: string
    author?: string | null
    additionalAuthors?: readonly string[]
    coverUrl?: string | null
    coverKey?: string | null
    coverWidths?: readonly number[] | null
    coverThumbhash?: string | null
    coverColors?: CoverColors | null
    isbn13?: string | null
  }
  trigger: ShelfRowTrigger
  origin: ShelfRowOrigin
  /** The original activation event, non-reactive (undefined for host calls). */
  event?: Event
  /** Null when no WebGL mesh/pose is available, the row is not laid out/visible or the context is lost. */
  measure: () => ShelfRowSelectionMeasure | null
  /** Idempotent; hides only the Book's mesh and freezes the row without reflow. */
  hold: () => boolean
  /** Idempotent; restores the mesh and row input; never touches Regal's pick or history. */
  release: () => void
  /** Fires once per hold for the first invalidation; unsubscribe with the returned function. */
  onInvalidate: (listener: (reason: ShelfRowInvalidation) => void) => () => void
}

/** Return true to consume the activation; false/undefined runs Regal's default row path. */
export type ShelfRowSelectionDelegate = (selection: ShelfRowSelection) => boolean

/**
 * The typed handle the Book sheet carries on `BookOpen.shelf`: an app-owned
 * plain-data contract (M1/M2), never a Three object or a Regal selection leak.
 * `initial` is the snapshot taken before hold; `measure()` is the live reading.
 */
export interface ShelfRowBookHandle {
  readonly kind: 'shelf-row'
  readonly bookId: string
  readonly origin: MemberShelfBookSheet['origin']
  readonly provenance: MemberShelfBookSheet['provenance']
  readonly trigger: ShelfRowTrigger
  readonly activation: ShelfRowOrigin
  readonly initial: ShelfRowSelectionMeasure | null
  readonly measure: () => ShelfRowSelectionMeasure | null
  readonly hold: () => boolean
  readonly release: () => void
  readonly onInvalidate: (listener: (reason: ShelfRowInvalidation) => void) => () => void
}

export interface ShelfRowBookHostContext {
  origin: MemberShelfBookSheet['origin']
  trigger: HTMLElement | null
  shelf?: ShelfRowBookHandle
}

/** The subset of the N1 Book detail controller the row bridge calls. */
export interface ShelfRowBookHost {
  canOpen: (to: string) => boolean
  openBook: (to: string, context: ShelfRowBookHostContext) => Promise<unknown>
}

export interface ShelfRowBridgeOptions {
  /** The row's explicit opt-in configuration; null/undefined leaves Regal's default activation untouched. */
  sheet: () => MemberShelfBookSheet | null | undefined
  /** The shell's Book detail controller (`useBookDetail()`), or null outside the signed-in shell. */
  controller: () => ShelfRowBookHost | null
}

export interface ShelfRowBridge {
  selection: ShelfRowSelectionDelegate
  /** The currently held handle, or null. */
  held: () => ShelfRowBookHandle | null
  /** Release the active hold (sheet closed, row unmount, teardown); idempotent. */
  release: () => void
}

/** The verified row's own first-frame preview (its authorized source, never another list or a title match). */
function previewOfSelection(selection: ShelfRowSelection): BookPreview | null {
  const book = selection.book
  const title = book.title?.trim()
  if (!title) return null
  const authors = [book.author ?? null, ...(book.additionalAuthors ?? [])]
    .filter((name): name is string => Boolean(name?.trim()))
    .map((name) => name.trim())
  return previewFromBook({
    id: selection.id,
    title,
    authors,
    coverUrl: book.coverUrl ?? null,
    coverKey: book.coverKey ?? null,
    coverWidths: book.coverWidths ?? null,
    coverThumbhash: book.coverThumbhash ?? null,
    coverColors: book.coverColors ?? null,
    isbn13: book.isbn13 ?? null,
  })
}

export function createShelfRowHandle(selection: ShelfRowSelection, sheet: MemberShelfBookSheet): ShelfRowBookHandle {
  return {
    kind: 'shelf-row',
    bookId: selection.id,
    origin: sheet.origin,
    provenance: sheet.provenance,
    trigger: selection.trigger,
    activation: selection.origin,
    initial: selection.measure(),
    measure: () => selection.measure(),
    hold: () => selection.hold(),
    release: () => selection.release(),
    onInvalidate: (listener) => selection.onInvalidate(listener),
  }
}

/** Focus return target: the scroller region or accessible-list button for keyboard activation, never the canvas. */
function focusTargetOf(selection: ShelfRowSelection): HTMLElement | null {
  if (selection.origin === 'canvas' || typeof HTMLElement === 'undefined') return null
  const event = selection.event
  const current = event?.currentTarget
  if (current instanceof HTMLElement) return current
  const target = event?.target
  if (target instanceof HTMLElement) return target
  return null
}

export function createShelfRowBridge(options: ShelfRowBridgeOptions): ShelfRowBridge {
  let active: { handle: ShelfRowBookHandle; unsubscribe: () => void } | null = null

  function releaseActive(expected?: ShelfRowBookHandle): void {
    if (!active || (expected && active.handle !== expected)) return
    const current = active
    active = null
    current.unsubscribe()
    current.handle.release()
  }

  const selection: ShelfRowSelectionDelegate = (candidate) => {
    const sheet = options.sheet()
    if (!sheet) return false
    const href = sheet.targets[candidate.id]
    if (!href) return false
    const target = parseBookTarget(href)
    if (target.kind !== 'sheet') return false
    const controller = options.controller()
    if (!controller || !controller.canOpen(href)) return false

    // Safety: R1 suppresses activations while held, but never keep two holds.
    releaseActive()
    const handle = createShelfRowHandle(candidate, sheet)
    const held = candidate.hold()
    if (held) {
      const unsubscribe = candidate.onInvalidate(() => releaseActive(handle))
      active = { handle, unsubscribe }
    }
    // Seed the sheet's first frame and identity from this verified row before the host mounts its body,
    // so a cold Book whose read is still pending can still fly from the measured row.
    const preview = previewOfSelection(candidate)
    if (preview) rememberPreview(target.key, preview)
    const context: ShelfRowBookHostContext = { origin: sheet.origin, trigger: focusTargetOf(candidate) }
    if (held) context.shelf = handle
    let opening: Promise<unknown>
    try {
      opening = controller.openBook(href, context)
    } catch {
      releaseActive(handle)
      return false
    }
    void opening
      .then((result) => {
        if (result !== 'opened') releaseActive(handle)
      })
      .catch(() => {
        releaseActive(handle)
      })
    return true
  }

  return {
    selection,
    held: () => active?.handle ?? null,
    release: () => releaseActive(),
  }
}
