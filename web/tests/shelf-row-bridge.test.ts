// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { squash } from './support/source'
import { friendMemberShelfBookSheet, ownMemberShelfBookSheet, publishedMemberShelfBookSheet, type MemberShelfBookSheet } from '../app/data/memberShelf'
import { forgetPreviews, previewOf } from '../app/utils/bookPreview'
import {
  createShelfRowBridge,
  type ShelfRowBookHost,
  type ShelfRowBookHostContext,
  type ShelfRowInvalidation,
  type ShelfRowSelection,
  type ShelfRowSelectionMeasure,
} from '../app/utils/shelfRowBridge'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * R2 bridge (row selection/measure/hold/release → owner-gated Book sheet):
 * pure delegate lifecycle, verified provenance handoff, hold/release and
 * invalidation, 2D/no-WebGL fallback wiring and no-Three-in-common-chunks
 * static checks. Synthetic ids only; no Regal layer and no stack needed.
 */
const read = (path: string) => readFileSync(join(process.cwd(), 'app', path), 'utf8')

const BOOK_A = '11111111-1111-4111-8111-111111111111'
const BOOK_B = '22222222-2222-4222-8222-222222222222'
const BOOK_MANUAL = '33333333-3333-4333-8333-333333333333'

function sheetOf(id = BOOK_A): MemberShelfBookSheet {
  return { origin: 'member-row', provenance: 'friend', targets: { [id]: `/book/${id}` } }
}

function makeSelection(
  id: string,
  over: Partial<{
    hold: boolean
    measure: ShelfRowSelectionMeasure | null
    origin: ShelfRowSelection['origin']
    trigger: ShelfRowSelection['trigger']
    event: Event
  }> = {},
) {
  const calls: string[] = []
  const snapshot = over.measure === undefined ? ({ bookId: id, rect: { left: 1, top: 2, width: 3, height: 4 } } as unknown as ShelfRowSelectionMeasure) : over.measure
  const listeners = new Set<(reason: ShelfRowInvalidation) => void>()
  const selection: ShelfRowSelection = {
    id,
    book: { id, title: 'A Book', author: 'A. Writer', additionalAuthors: [] },
    trigger: over.trigger ?? 'pointer',
    origin: over.origin ?? 'canvas',
    event: over.event,
    measure: () => {
      calls.push('measure')
      return snapshot
    },
    hold: () => {
      calls.push('hold')
      return over.hold ?? true
    },
    release: () => {
      calls.push('release')
    },
    onInvalidate: (listener) => {
      calls.push('invalidate-subscribe')
      listeners.add(listener)
      return () => {
        calls.push('invalidate-unsubscribe')
        listeners.delete(listener)
      }
    },
  }
  return {
    selection,
    calls,
    snapshot,
    listenerCount: () => listeners.size,
    fire(reason: ShelfRowInvalidation) {
      for (const listener of [...listeners]) listener(reason)
    },
  }
}

function makeHost(over: { canOpen?: boolean; result?: string; reject?: boolean; throws?: boolean } = {}) {
  const opens: { to: string; context: ShelfRowBookHostContext }[] = []
  const canOpen = vi.fn((_to: string) => over.canOpen ?? true)
  const openBook = vi.fn((to: string, context: ShelfRowBookHostContext): Promise<unknown> => {
    opens.push({ to, context })
    if (over.throws) throw new Error('open failed')
    if (over.reject) return Promise.reject(new Error('open rejected'))
    return Promise.resolve(over.result ?? 'opened')
  })
  const host: ShelfRowBookHost = { canOpen, openBook }
  return { host, opens, canOpen, openBook }
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
}

describe('R2 selection delegate: verified activation, hold and release', () => {
  it('consumes a verified friend Book before Regal default, measuring before hold, opening the sheet with the typed handle', async () => {
    const sheet = sheetOf(BOOK_A)
    const { host, opens } = makeHost({ result: 'opened' })
    const bridge = createShelfRowBridge({ sheet: () => sheet, controller: () => host })
    const mock = makeSelection(BOOK_A)
    expect(bridge.selection(mock.selection)).toBe(true)
    // The delegate returns true, so Regal's requestSelection skips its old pick/breakout/history path.
    expect(mock.calls.slice(0, 2)).toEqual(['measure', 'hold'])
    expect(mock.calls).toContain('invalidate-subscribe')
    expect(opens).toHaveLength(1)
    expect(defined(opens[0]).to).toBe(`/book/${BOOK_A}`)
    expect(defined(opens[0]).context.origin).toBe('member-row')
    expect(defined(opens[0]).context.trigger).toBeNull()
    const handle = bridge.held()
    expect(handle).not.toBeNull()
    expect(defined(handle)).toMatchObject({
      kind: 'shelf-row',
      bookId: BOOK_A,
      origin: 'member-row',
      provenance: 'friend',
      trigger: 'pointer',
      activation: 'canvas',
      initial: mock.snapshot,
    })
    expect(defined(opens[0]).context.shelf).toBe(handle)
    expect(defined(handle).measure()).toBe(mock.snapshot)
    expect(mock.calls.filter((call) => call === 'measure')).toHaveLength(2)
    await flush()
    expect(bridge.held()).toBe(handle)
    bridge.release()
    expect(mock.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(mock.listenerCount()).toBe(0)
    // Idempotent: a second release changes nothing.
    bridge.release()
    expect(mock.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(bridge.held()).toBeNull()
  })

  it('maps own profile row origin too, and never holds/changes anything for ineligible selections', () => {
    const own = ownMemberShelfBookSheet([{ id: 'entry', status: 'finished', addedAt: '', book: { id: BOOK_B, title: 'B', authors: [], source: 'import' } as never, pageCountOverride: null, latestSession: null }])
    const { host, opens } = makeHost()
    const controller = () => host
    for (const [sheet, id] of [
      [null, BOOK_A],
      [undefined, BOOK_A],
      [publishedMemberShelfBookSheet(), BOOK_A],
      [own, BOOK_A],
      [sheetOf(BOOK_A), BOOK_MANUAL],
      [sheetOf(BOOK_A), 'unknown-id'],
      [{ origin: 'profile-row', provenance: 'own', targets: { [BOOK_A]: '/book/not-a-valid-key' } } as MemberShelfBookSheet, BOOK_A],
      [{ origin: 'profile-row', provenance: 'own', targets: { [BOOK_A]: '/author/nope' } } as MemberShelfBookSheet, BOOK_A],
    ] as [MemberShelfBookSheet | null | undefined, string][]) {
      const bridge = createShelfRowBridge({ sheet: () => sheet, controller })
      const mock = makeSelection(id)
      expect(bridge.selection(mock.selection), `${id} in ${sheet?.provenance ?? 'no sheet'}`).toBe(false)
      expect(mock.calls).toEqual([])
      expect(bridge.held()).toBeNull()
    }
    expect(opens).toEqual([])
    // Non-owner / wide / standalone: controller.canOpen false runs the legacy Regal path untouched.
    const off = makeHost({ canOpen: false })
    const bridge = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => off.host })
    const mock = makeSelection(BOOK_A)
    expect(bridge.selection(mock.selection)).toBe(false)
    expect(mock.calls).toEqual([])
    expect(off.opens).toEqual([])
    // No shell controller (outside the signed-in shell): legacy too.
    const none = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => null })
    expect(none.selection(makeSelection(BOOK_A).selection)).toBe(false)
    // Own profile verified origin is carried through.
    const ownSheet = ownMemberShelfBookSheet([{ id: 'e', status: 'reading', addedAt: '', book: { id: BOOK_A, title: 'A', authors: [], source: 'import' } as never, pageCountOverride: null, latestSession: null }])
    const ownHost = makeHost()
    const ownBridge = createShelfRowBridge({ sheet: () => ownSheet, controller: () => ownHost.host })
    expect(ownBridge.selection(makeSelection(BOOK_A).selection)).toBe(true)
    expect(defined(ownHost.opens[0]).context.origin).toBe('profile-row')
    ownBridge.release()
  })

  it('seeds the verified row\'s own preview/identity for a cold open and never for an ineligible row', async () => {
    forgetPreviews()
    const { host, opens } = makeHost()
    const bridge = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => host })
    const verified = makeSelection(BOOK_A).selection
    verified.book = { ...verified.book, title: 'A Cold Book', author: 'A. Writer', additionalAuthors: ['B. Writer'], coverUrl: '/cover/cold.jpg' }
    expect(bridge.selection(verified)).toBe(true)
    expect(opens).toHaveLength(1)
    expect(previewOf(BOOK_A)).toMatchObject({
      title: 'A Cold Book',
      authors: ['A. Writer', 'B. Writer'],
      coverUrl: '/cover/cold.jpg',
      identity: BOOK_A,
    })
    // The preview is seeded from the verified row's own book only, before the host opens the sheet.
    expect(defined(opens[0]).context.shelf).toBe(bridge.held())
    bridge.release()
    expect(previewOf(BOOK_A)).not.toBeNull()

    forgetPreviews()
    // Ineligible/inaccessible selection: never seeds or opens anything.
    const ineligibleSheet = { origin: 'member-row', provenance: 'friend', targets: {} } as MemberShelfBookSheet
    const blocked = createShelfRowBridge({ sheet: () => ineligibleSheet, controller: () => host })
    expect(blocked.selection(makeSelection(BOOK_A).selection)).toBe(false)
    expect(previewOf(BOOK_A)).toBeNull()
    expect(opens).toHaveLength(1)

    // A controller that would fall back (non-owner / wide / standalone) also never seeds a preview.
    forgetPreviews()
    const offHost = makeHost({ canOpen: false })
    const offBridge = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => offHost.host })
    expect(offBridge.selection(makeSelection(BOOK_A).selection)).toBe(false)
    expect(previewOf(BOOK_A)).toBeNull()
    expect(offHost.opens).toEqual([])

    // A verified row with no title has no verified first-frame copy: no synthetic/fabricated preview.
    forgetPreviews()
    const silentBridge = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => host })
    const untitled = makeSelection(BOOK_A).selection
    untitled.book = { id: BOOK_A }
    expect(silentBridge.selection(untitled)).toBe(true)
    expect(previewOf(BOOK_A)).toBeNull()
    silentBridge.release()
    forgetPreviews()
  })

  it('offers a 2D open when hold fails or WebGL is absent: consumes, opens without a shelf handle, no release due', async () => {
    const { host, opens } = makeHost({ result: 'opened' })
    const bridge = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => host })
    const mock = makeSelection(BOOK_A, { hold: false })
    expect(bridge.selection(mock.selection)).toBe(true)
    expect(mock.calls).toEqual(['measure', 'hold'])
    expect(defined(opens[0]).context.shelf).toBeUndefined()
    expect(bridge.held()).toBeNull()
    await flush()
    expect(mock.calls.filter((call) => call === 'release')).toHaveLength(0)
  })

  it('releases when opening falls back, is ignored/rejected, throws, or invalidates', async () => {
    for (const options of [{ result: 'ignored' }, { result: 'navigated' }, { reject: true }]) {
      const { host } = makeHost(options)
      const bridge = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => host })
      const mock = makeSelection(BOOK_A)
      expect(bridge.selection(mock.selection)).toBe(true)
      await flush()
      expect(mock.calls.filter((call) => call === 'release')).toHaveLength(1)
      expect(bridge.held()).toBeNull()
      expect(mock.listenerCount()).toBe(0)
    }

    const { host } = makeHost({ throws: true })
    const bridge = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => host })
    const throwing = makeSelection(BOOK_A)
    // A controller that throws synchronously does not swallow the activation into a stuck hold.
    expect(bridge.selection(throwing.selection)).toBe(false)
    expect(throwing.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(bridge.held()).toBeNull()

    const { host: live } = makeHost({ result: 'opened' })
    const invalidated = createShelfRowBridge({ sheet: () => sheetOf(BOOK_A), controller: () => live })
    const mock = makeSelection(BOOK_A)
    expect(invalidated.selection(mock.selection)).toBe(true)
    mock.fire('context-lost')
    expect(mock.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(mock.listenerCount()).toBe(0)
    expect(invalidated.held()).toBeNull()
    // A second invalidation/bridge release after release does nothing.
    mock.fire('resize')
    invalidated.release()
    expect(mock.calls.filter((call) => call === 'release')).toHaveLength(1)
  })

  it('returns focus to the keyboard scroller or accessible-list control, never the canvas', () => {
    const button = document.createElement('button')
    const event = { currentTarget: button, target: button } as unknown as Event
    const { host, opens } = makeHost()
    const sheet = sheetOf(BOOK_A)
    const bridge = createShelfRowBridge({ sheet: () => sheet, controller: () => host })
    expect(bridge.selection(makeSelection(BOOK_A, { origin: 'accessible-list', trigger: 'keyboard', event }).selection)).toBe(true)
    expect(defined(opens[0]).context.trigger).toBe(button)
    bridge.release()
    expect(bridge.selection(makeSelection(BOOK_A, { origin: 'canvas', trigger: 'pointer', event }).selection)).toBe(true)
    expect(defined(opens[1]).context.trigger).toBeNull()
    bridge.release()
    // Friend manual/unverified targets are absent from the map, so their activation stays legacy.
    const friend = friendMemberShelfBookSheet([
      { book: { id: BOOK_MANUAL, title: 'M', authors: [], year: null, coverUrl: null, coverThumbhash: null, coverColors: null, coverKey: null, coverWidths: null, manual: true, unverified: false }, endedOn: null, rating: null, review: null, spoilers: false, folded: false, sessionId: null, likes: 0, liked: false } as never,
      { book: { id: BOOK_B, title: 'U', authors: [], year: null, coverUrl: null, coverThumbhash: null, coverColors: null, coverKey: null, coverWidths: null, manual: false, unverified: true }, endedOn: null, rating: null, review: null, spoilers: false, folded: false, sessionId: null, likes: 0, liked: false } as never,
    ])
    const legacy = createShelfRowBridge({ sheet: () => friend, controller: () => host })
    expect(legacy.selection(makeSelection(BOOK_MANUAL).selection)).toBe(false)
    expect(legacy.selection(makeSelection(BOOK_B).selection)).toBe(false)
  })
})

describe('R2 row wiring, fallback and no-Three common chunks', () => {
  it('Row.vue passes the R1 selection delegate to RegalBooksRow and connects the N1 controller before old breakout', () => {
    const row = read('components/shelf/Row.vue')
    expect(row).toMatch(/<RegalBooksRow\b[^>]*:selection="selection"/)
    expect(row).toMatch(/<RegalBooksRow\b[^>]*inspect="viewport"/)
    expect(row).toMatch(/<RegalBooksRow\b[^>]*:back-button="false"/)
    expect(row).toMatch(/<RegalBooksRow\b[^>]*rotate="turntable"/)
    expect(row).toContain("import { useBookDetail } from '~/composables/useBookDetail'")
    expect(row).toContain('createShelfRowBridge')
    expect(row).toContain('canOpen: (to) => controller.canOpen(to)')
    expect(row).toContain('openBook: (to, context) => controller.openBook(to, context)')
    expect(row).toContain('sheet: () => props.bookSheet ?? null')
    // The bridge release waits for the sheet's full leave (phase idle), after the flight's reverse hold landed.
    expect(row).toContain('() => controller.open.value, () => controller.phase.value')
    expect(row).toContain("if (!open && phase === 'idle') bridge.release()")
    expect(row).not.toMatch(/if \(!open\) bridge\.release\(\)/)
    expect(row).toContain('onBeforeUnmount(() => bridge.release())')
    // Details remain Regal's legacy slot for the rows that did not opt in (and never a second sheet here).
    expect(row).toContain('#detail="{ book, close, flip, face, sheet }"')
    expect(row).toContain('<ShelfBookSheet')
  })

  it('Row.vue offers a labelled, authorized 2D fallback only for opted-in rows (no-WebGL/error/context-lost)', () => {
    const row = read('components/shelf/Row.vue')
    expect(squash(row)).toMatch(/<template v-if="props\.bookSheet" #fallback="\{ books, reason \}">/)
    expect(row).toContain('role="list"')
    expect(row).toContain(':aria-label="props.label || undefined"')
    expect(row).toContain(':data-reason="reason"')
    expect(row).toContain('data-testid="shelfRow.fallback"')
    expect(squash(row)).toContain(squash('<BookLink v-if="fallbackHref(fallbackBook.id)"'))
    expect(row).toContain(':origin="props.bookSheet.origin"')
    expect(row).toContain(':flight="false"')
    expect(row).toContain('data-testid="shelfRow.fallbackBook"')
    expect(row).toContain('data-testid="shelfRow.fallbackInaccessible"')
    expect(row).toContain('props.bookSheet?.targets[id] ?? null')
    // A row without the opt-in keeps Regal's own default status line.
    expect(row).not.toContain('3D view unavailable')
  })

  it('RowCard keeps the 22rem card, near-viewport gating, noChunk and LazyShelfRow, passing the explicit opt-in', () => {
    const card = read('components/shelf/RowCard.vue')
    expect(card).toContain('bookSheet?: MemberShelfBookSheet | null')
    expect(card).toMatch(/<LazyShelfRow\b[^>]*:book-sheet="bookSheet \?\? null"/)
    expect(card).toContain('IntersectionObserver')
    expect(card).toContain("rootMargin: '100% 0px'")
    expect(card).toContain('noChunk')
    expect(card).toContain('data-testid="shelf.noChunk"')
    expect(card).toMatch(/\.card\s*\{\s*height: 22rem;\s*\}/)
    expect(card).not.toContain('height: 18rem')
  })

  it('keeps the absent/no-Regal build and no-Three common chunks; only Row.vue (regal chunk) imports Three and guards Timer', () => {
    expect(read('regal/Absent.vue')).toContain('<span hidden />')
    const config = read('../regal.config.ts')
    expect(config).toContain("const absent = join(nuxt.options.srcDir, 'regal', 'Absent.vue')")
    expect(config).toContain('if (SHELF_COMPONENT.test(source)) return absent')
    expect(config).toContain("return [['github:fabkho/regal'")
    expect(config).not.toContain('f159dea')
    // The default sheet and common app modules stay free of Three/TresJS/Regal layer imports.
    for (const file of [
      'utils/shelfRowBridge.ts',
      'data/memberShelf.ts',
      'components/shelf/RowCard.vue',
      'components/profile/Shelf.vue',
      'pages/friends/[member]/index.vue',
      'composables/useBookDetail.ts',
      'utils/bookSheet.ts',
      'components/book/DetailSheet.vue',
      'components/book/Link.vue',
    ]) {
      const source = read(file)
      expect(source, file).not.toMatch(/from ['"]three['"]/)
      expect(source, file).not.toMatch(/@tresjs/)
      expect(source, file).not.toMatch(/#layers\/regal/)
    }
    // Row.vue stays in the lazy `regal` chunk and keeps the Timer guard.
    const row = read('components/shelf/Row.vue')
    expect(row).toMatch(/^import \{ Timer \} from 'three'$/m)
    expect(row).toMatch(/^guardTimerVisibility\(Timer\)$/m)
    expect(read('components/shelf/YearRow.vue')).toContain(':book-sheet="bookSheet ?? null"')
    expect(read('components/home/TallySheet.vue')).not.toContain(':book-sheet=')
    expect(read('pages/r/[token]/index.vue')).not.toContain(':book-sheet=')
  })
})
