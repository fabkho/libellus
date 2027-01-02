import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { effectScope, nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionErrorCode } from '~/data/collections'
import type { RemovalUndo } from '~/stores/collections'
import {
  COLLECTION_UNDO_ERROR_MS,
  COLLECTION_UNDO_MS,
  useCollectionUndoNote,
  type CollectionUndoStore,
} from '../app/composables/useCollectionUndoNote'
import { verify } from '../scripts/i18n/verify.mjs'

/**
 * The Collection removal Undo toast (components/collections/CollectionUndoNote.vue,
 * composables/useCollectionUndoNote.ts): matching the current Collection, the 5 s timer and
 * replacement reset, the busy single attempt, refusal alerts (offline keeps Unfo for retry),
 * leaving the page, its copy in both languages and the component's layout/accessibility contract.
 */

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const readJson = (name: string) => JSON.parse(readFileSync(join(web, 'i18n/locales', name), 'utf8')) as Record<string, unknown>

function removal(entryId: string, title: string, removedAt: string, collectionId = 'shelf', collectionName = 'Shelf') {
  return {
    collectionId,
    collectionName,
    entryId,
    position: 2,
    title,
    removedAt,
  } as unknown as RemovalUndo
}

const T0 = '2026-10-20T08:00:00.000Z'
const T1 = '2026-10-20T08:00:01.000Z'

type Answer = CollectionErrorCode | null

function makeStore(initial: RemovalUndo | null = null) {
  const state = reactive({
    removalUndo: initial,
    undoing: false,
  })
  const calls = { undo: 0, dismiss: 0 }
  let answer: Answer | null = null
  let gate: Promise<void> | null = null
  let onStart: (() => void) | null = null

  const store: CollectionUndoStore = Object.assign(state, {
    undoRemoval: () => {
      calls.undo++
      state.undoing = true
      onStart?.()
      return (async () => {
        if (gate) await gate
        // The real store clears the payload on every refusal but offline, then reloads.
        if (answer !== 'offline') state.removalUndo = null
        state.undoing = false
        return answer
      })()
    },
    dismissRemovalUndo: () => {
      calls.dismiss++
      state.removalUndo = null
    },
  })

  return {
    store,
    state,
    calls,
    setAnswer(next: Answer | null, nextGate: Promise<void> | null = null, start?: () => void) {
      answer = next
      gate = nextGate
      onStart = start ?? null
    },
  }
}

let scope: ReturnType<typeof effectScope> | null = null

function setup(store: CollectionUndoStore, options: Parameters<typeof useCollectionUndoNote>[2] = {}, id = 'shelf') {
  scope = effectScope()
  const note = scope.run(() => useCollectionUndoNote(() => id, store, options))
  if (!note) throw new Error('the toast composable did not start')
  return { note, stop: () => scope?.stop() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse(T0))
})

afterEach(() => {
  scope?.stop()
  scope = null
  vi.useRealTimers()
})

describe('useCollectionUndoNote', () => {
  it('shows only the current Collection removal, holds the payload for the leave fade and dismisses after 5 s', async () => {
    const { store, state, calls } = makeStore()
    const { note } = setup(store)
    expect(note.visible.value).toBe(false)
    expect(note.shown.value).toBeNull()

    state.removalUndo = removal('other-entry', 'Other', T0, 'other', 'Other shelf')
    await nextTick()
    expect(note.visible.value).toBe(false)
    expect(note.shown.value).toBeNull()

    const pending = removal('entry-b', 'Middle Book', T0)
    state.removalUndo = pending
    await nextTick()
    expect(note.visible.value).toBe(true)
    expect(note.shown.value).toEqual(pending)

    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS - 1)
    expect(calls.dismiss).toBe(0)
    expect(note.visible.value).toBe(true)

    await vi.advanceTimersByTimeAsync(1)
    expect(calls.dismiss).toBe(1)
    expect(state.removalUndo).toBeNull()
    expect(note.visible.value).toBe(false)
    // Kept while its Transition leaves.
    expect(note.shown.value).toEqual(pending)
  })

  it('resets the timer on a replacement without stacking a second toast and keeps the timer on an in-place refresh', async () => {
    const { store, state, calls } = makeStore(removal('entry-a', 'Alpha', T0))
    const { note } = setup(store)
    expect(note.shown.value?.entryId).toBe('entry-a')

    await vi.advanceTimersByTimeAsync(4000)
    expect(calls.dismiss).toBe(0)
    // Same removal refreshed (another edition changed its title): new words, same timer.
    state.removalUndo = { ...removal('entry-a', 'Alpha Revised', T0) }
    await nextTick()
    expect(note.shown.value?.title).toBe('Alpha Revised')
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls.dismiss).toBe(1)

    // A fresh removal replaces the payload and starts a full 5 s again.
    state.removalUndo = removal('entry-b', 'Bravo', T1)
    await nextTick()
    expect(note.shown.value?.entryId).toBe('entry-b')
    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS - 1)
    expect(calls.dismiss).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.dismiss).toBe(2)
  })

  it('holds the countdown while a modal layer covers the page and starts a full 5 s once uncovered', async () => {
    const covered = ref(true)
    const { store, state, calls } = makeStore()
    const { note } = setup(store, { paused: () => covered.value })
    const pending = removal('entry-a', 'Alpha', T0)

    state.removalUndo = pending
    await nextTick()
    expect(note.visible.value).toBe(true)
    expect(note.shown.value).toEqual(pending)

    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS * 2)
    expect(calls.dismiss, 'no dismiss while a sheet hides the toast').toBe(0)
    expect(note.visible.value).toBe(true)

    covered.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS - 1)
    expect(calls.dismiss).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.dismiss).toBe(1)
    expect(state.removalUndo).toBeNull()
    expect(note.visible.value).toBe(false)
  })

  it('pauses a running countdown when a sheet opens and gives the full 5 s again after it closes', async () => {
    const covered = ref(false)
    const { store, state, calls } = makeStore(removal('entry-a', 'Alpha', T0))
    const { note } = setup(store, { paused: () => covered.value })

    await vi.advanceTimersByTimeAsync(4000)
    expect(calls.dismiss).toBe(0)
    covered.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS + 1000)
    expect(calls.dismiss).toBe(0)
    expect(note.visible.value).toBe(true)

    covered.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS - 1)
    expect(calls.dismiss).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.dismiss).toBe(1)
    expect(state.removalUndo).toBeNull()
  })

  it('keeps a replacement made under a sheet until uncovered, then runs its own full 5 s', async () => {
    const covered = ref(false)
    const { store, state, calls } = makeStore(removal('entry-a', 'Alpha', T0))
    const { note } = setup(store, { paused: () => covered.value })

    await vi.advanceTimersByTimeAsync(2000)
    covered.value = true
    await nextTick()
    const replacement = removal('entry-b', 'Bravo', T1)
    state.removalUndo = replacement
    await nextTick()
    expect(note.shown.value).toEqual(replacement)
    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS * 2)
    expect(calls.dismiss).toBe(0)

    covered.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS - 1)
    expect(calls.dismiss).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.dismiss).toBe(1)
    expect(state.removalUndo).toBeNull()
  })

  it('makes one Undo attempt while busy, stops the auto-dismiss timer, and announces the restoration', async () => {
    const { store, state, calls, setAnswer } = makeStore(removal('entry-a', 'Alpha', T0))
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const finished: string[] = []
    const { note } = setup(store, { restoredMessage: (undo) => `Restored ${undo.title} to ${undo.collectionName}` })
    setAnswer(null, gate)

    const first = note.undo().then((code) => {
      finished.push('first')
      return code
    })
    const second = await note.undo()
    expect(second).toBeNull()
    expect(state.undoing).toBe(true)
    expect(calls.undo).toBe(1)

    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS + 1000)
    expect(calls.dismiss).toBe(0)
    expect(finished).toEqual([])

    release()
    expect(await first).toBeNull()
    expect(state.undoing).toBe(false)
    expect(state.removalUndo).toBeNull()
    expect(note.error.value).toBeNull()
    expect(note.announcement.value).toBe('Restored Alpha to Shelf')
  })

  it('shows a refusal as a quiet alert that outlives the cleared toast and goes after 5 s', async () => {
    const { store, state, setAnswer } = makeStore(removal('entry-a', 'Alpha', T0))
    const { note } = setup(store)
    setAnswer('position_taken')

    expect(await note.undo()).toBe('position_taken')
    expect(state.removalUndo).toBeNull()
    await nextTick()
    expect(note.visible.value).toBe(false)
    expect(note.error.value).toBe('position_taken')
    expect(note.shown.value?.title).toBe('Alpha')

    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_ERROR_MS - 1)
    expect(note.error.value).toBe('position_taken')
    await vi.advanceTimersByTimeAsync(1)
    expect(note.error.value).toBeNull()
  })

  it('keeps the toast and button for an offline retry, past the original timer, until a retry succeeds', async () => {
    const { store, state, calls, setAnswer } = makeStore(removal('entry-a', 'Alpha', T0))
    const { note } = setup(store, { restoredMessage: (undo) => `Restored ${undo.title} to ${undo.collectionName}` })
    setAnswer('offline')

    expect(await note.undo()).toBe('offline')
    expect(state.undoing).toBe(false)
    expect(note.error.value).toBe('offline')
    expect(note.visible.value).toBe(true)
    expect(state.removalUndo?.entryId).toBe('entry-a')

    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS + 1000)
    expect(calls.dismiss).toBe(0)
    expect(note.visible.value).toBe(true)
    expect(note.error.value).toBeNull()

    setAnswer(null)
    expect(await note.undo()).toBeNull()
    expect(state.removalUndo).toBeNull()
    expect(note.error.value).toBeNull()
    expect(note.announcement.value).toBe('Restored Alpha to Shelf')
  })

  it('clears its timers and drops only its own pending Undo when the page leaves', async () => {
    const { store, state, calls } = makeStore(removal('entry-a', 'Alpha', T0))
    const { note, stop } = setup(store)
    expect(note.visible.value).toBe(true)

    stop()
    expect(calls.dismiss).toBe(1)
    expect(state.removalUndo).toBeNull()
    await vi.advanceTimersByTimeAsync(COLLECTION_UNDO_MS + 1000)
    expect(calls.dismiss).toBe(1)

    const other = makeStore(removal('entry-b', 'Bravo', T0, 'other', 'Other shelf'))
    const second = setup(other.store)
    expect(second.note.visible.value).toBe(false)
    second.stop()
    expect(other.calls.dismiss).toBe(0)
    expect(other.state.removalUndo?.entryId).toBe('entry-b')
  })

  it('follows the route id changing under the same page', async () => {
    const { store, state } = makeStore(removal('entry-a', 'Alpha', T0, 'one', 'One'))
    scope = effectScope()
    const one = reactive({ id: 'one' })
    const note = scope.run(() => useCollectionUndoNote(() => one.id, store))
    if (!note) throw new Error('the toast composable did not start')
    expect(note.visible.value).toBe(true)

    one.id = 'two'
    await nextTick()
    expect(note.visible.value).toBe(false)
    state.removalUndo = removal('entry-b', 'Bravo', T1, 'two', 'Two')
    await nextTick()
    expect(note.visible.value).toBe(true)
    expect(note.shown.value?.entryId).toBe('entry-b')
  })
})

describe('collection Undo toast copy and error mapping', () => {
  const en = readJson('en.json') as Record<string, Record<string, unknown>>
  const de = readJson('de.json') as Record<string, Record<string, unknown>>
  const keys = ['collection.removed', 'collection.undo', 'collection.undoing', 'collection.restored']

  it('has the new keys in English and German with the same placeholders', () => {
    const report = verify(en, de, { keys })
    expect(report.errors).toEqual([])
    expect(en.collection?.removed).toBe('Removed {title} from {name}')
    expect(de.collection?.removed).toBe('{title} aus {name} entfernt')
    expect(en.collection?.undo).toBe('Undo')
    expect(de.collection?.undo).toBe('Rückgängig')
    expect(String(en.collection?.removed).replace('{title}', 'Piranesi').replace('{name}', 'Sci-fi')).toBe('Removed Piranesi from Sci-fi')
    expect(String(de.collection?.removed).replace('{title}', 'Piranesi').replace('{name}', 'Sci-fi')).toBe('Piranesi aus Sci-fi entfernt')
  })

  it('maps every Collection error code to copy in both languages, including the restore refusals', () => {
    const codes = ['name_invalid', 'name_taken', 'collection_missing', 'already_in_collection', 'not_in_collection', 'entry_missing', 'position_invalid', 'position_taken', 'order_mismatch', 'book_invalid', 'not_signed_in', 'unknown', 'offline']
    for (const code of codes) {
      expect(String((en.collections?.error as Record<string, unknown>)?.[code] ?? ''), `en ${code}`).not.toBe('')
      expect(String((de.collections?.error as Record<string, unknown>)?.[code] ?? ''), `de ${code}`).not.toBe('')
    }
  })
})

describe('CollectionUndoNote component and Collection page hookup contract', () => {
  const component = read('components/collections/CollectionUndoNote.vue')
  const composable = read('composables/useCollectionUndoNote.ts')
  const page = read('pages/collections/[id].vue')

  it('floats the toast above the tab bar with the shared pill/transition pattern and no pointer trap', () => {
    expect(component).toContain('bottom: calc(var(--float-bottom) + var(--size-tab-bar) + var(--spacing-sm) - var(--viewport-pan, 0px));')
    expect(component).toContain('pointer-events-none fixed inset-x-ms z-30 mx-auto flex max-w-(--size-max-content)')
    expect(component).toContain('pointer-events-auto flex min-h-(--size-button) max-w-full items-center gap-sm rounded-pill bg-surface-raised')
    expect(component).toContain('shadow-raised edge')
    expect(component).toContain('<Transition name="note">')
    expect(component).toContain('translate: 0 var(--spacing-sm);')
    expect(component).toContain('@media (prefers-reduced-motion: reduce)')
    expect(component).toContain('transition: none;')
    expect(component).toContain('line-clamp-2 wrap-anywhere')
  })

  it('shows Removed {title} from {name} with a busy-disabled Undo, polite status, quiet alert and restored announcement', () => {
    expect(component).toContain('role="status"')
    expect(component).toContain('data-testid="collectionUndo"')
    expect(component).toContain("t('collection.removed', { title: shown.title, name: shown.collectionName })")
    expect(component).toContain('data-testid="collectionUndo.undo"')
    expect(component).toContain(':disabled="collections.undoing"')
    expect(component).toContain("collections.undoing ? t('collection.undoing') : t('collection.undo')")
    expect(component).toContain('data-testid="collectionUndo.error"')
    expect(component).toContain('role="alert"')
    expect(component).toContain('t(`collections.error.${error}`)')
    expect(component).toContain('data-testid="collectionUndo.announcement"')
    expect(component).toContain('aria-live="polite"')
    expect(component).not.toContain('autofocus')
    expect(component).toContain("useCollectionUndoNote(() => props.collectionId, collections")
    expect(component).toContain('const modalShown = useModalShown()')
    expect(component).toContain('paused: () => modalShown.value')
    expect(composable).toContain('paused?: () => boolean')
    expect(component).toContain('collections.undoing')
    expect(composable).toContain('COLLECTION_UNDO_MS = 5000')
    expect(composable).toContain('COLLECTION_UNDO_ERROR_MS = 5000')
    expect(composable).toContain('collections.undoRemoval()')
    expect(composable).toContain('collections.dismissRemovalUndo()')
    expect(composable).toContain('onScopeDispose')
  })

  it('mounts the toast on the Collection page with the route id and leaves the L2 page content alone', () => {
    expect(page).toContain("import CollectionUndoNote from '~/components/collections/CollectionUndoNote.vue'")
    expect(page).toContain('<CollectionUndoNote :collection-id="id" />')
    expect(page).toContain('<CollectionsEntryList')
    expect(page).toContain('data-testid="collection.sort"')
    const mounted = page.indexOf('<CollectionUndoNote :collection-id="id" />')
    const rootClosed = page.lastIndexOf('</div>')
    expect(mounted).toBeGreaterThan(page.indexOf('<CollectionsSortSheet'))
    expect(mounted).toBeLessThan(rootClosed)
  })
})
