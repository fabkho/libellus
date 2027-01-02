import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { CollectionErrorCode } from '~/data/collections'
import type { RemovalUndo } from '~/stores/collections'

/** How long an untouched Undo toast waits before dismissing the pending removal. */
export const COLLECTION_UNDO_MS = 5000
/** How long an Undo refusal stays under the toast before it goes by itself. */
export const COLLECTION_UNDO_ERROR_MS = 5000

/** The part of the Collections store the toast reads and calls (a Pinia store satisfies it). */
export type CollectionUndoStore = {
  removalUndo: RemovalUndo | null
  undoing: boolean
  undoRemoval: () => Promise<CollectionErrorCode | null>
  dismissRemovalUndo: () => void
}

export type CollectionUndoNoteOptions = {
  /** The polite words said after an Undo succeeds (localised by the caller). */
  restoredMessage?: (undo: RemovalUndo) => string
  /** Whether a sheet or dialog covers the page now: the countdown waits until it is uncovered. */
  paused?: () => boolean
}

/**
 * The Collection removal Undo toast's state: shows the pending removal while it belongs to this
 * Collection, holds the last payload for its leave fade, auto-dismisses after 5 s (replacement
 * resets the timer), turns an Undo refusal into an error that outlives a cleared toast, and
 * dismisses the pending removal when the page goes (so a stale toast never returns on a later visit).
 */
export function useCollectionUndoNote(
  collectionId: () => string,
  collections: CollectionUndoStore,
  options: CollectionUndoNoteOptions = {},
) {
  const shown = shallowRef<RemovalUndo | null>(null)
  const error = ref<CollectionErrorCode | null>(null)
  const announcement = ref('')
  let dismissTimer: ReturnType<typeof setTimeout> | null = null
  let errorTimer: ReturnType<typeof setTimeout> | null = null

  const matches = (undo: RemovalUndo | null): undo is RemovalUndo => Boolean(undo && undo.collectionId === collectionId())
  const visible = computed(() => matches(collections.removalUndo))
  const isPaused = () => options.paused?.() ?? false

  function clearDismissTimer() {
    if (dismissTimer) {
      clearTimeout(dismissTimer)
      dismissTimer = null
    }
  }

  function clearErrorTimer() {
    if (errorTimer) {
      clearTimeout(errorTimer)
      errorTimer = null
    }
  }

  function scheduleDismiss(undo: RemovalUndo) {
    clearDismissTimer()
    // A sheet over the Collection hides the toast: its 5 s start once the page is uncovered.
    if (isPaused()) return
    dismissTimer = setTimeout(() => {
      dismissTimer = null
      if (isPaused()) return
      const current = collections.removalUndo
      if (current && current.collectionId === collectionId() && current.entryId === undo.entryId && current.removedAt === undo.removedAt) {
        collections.dismissRemovalUndo()
      }
    }, COLLECTION_UNDO_MS)
  }

  function showError(code: CollectionErrorCode) {
    error.value = code
    clearErrorTimer()
    errorTimer = setTimeout(() => {
      errorTimer = null
      error.value = null
    }, COLLECTION_UNDO_ERROR_MS)
  }

  watch(
    [() => collections.removalUndo, collectionId] as const,
    ([undo]) => {
      if (matches(undo)) {
        const replaced =
          !shown.value ||
          shown.value.collectionId !== undo.collectionId ||
          shown.value.entryId !== undo.entryId ||
          shown.value.removedAt !== undo.removedAt
        // The payload can be refreshed in place (a new edition): keep its timer, show the new words.
        shown.value = undo
        if (replaced) {
          error.value = null
          clearErrorTimer()
          announcement.value = ''
          scheduleDismiss(undo)
        }
      } else {
        clearDismissTimer()
      }
    },
    { immediate: true },
  )

  watch(
    () => options.paused?.() ?? false,
    (pausedNow) => {
      if (pausedNow) {
        clearDismissTimer()
        return
      }
      const pending = collections.removalUndo
      if (matches(pending) && !collections.undoing) scheduleDismiss(pending)
    },
  )

  async function undo(): Promise<CollectionErrorCode | null> {
    if (collections.undoing) return null
    const pending = collections.removalUndo
    if (!matches(pending)) return null
    // The member chose Undo: stop the auto-dismiss so an in-flight or failed attempt can be retried.
    clearDismissTimer()
    error.value = null
    clearErrorTimer()
    announcement.value = ''
    const code = await collections.undoRemoval()
    if (code) {
      showError(code)
      return code
    }
    announcement.value = options.restoredMessage?.(pending) ?? ''
    return null
  }

  onScopeDispose(() => {
    clearDismissTimer()
    clearErrorTimer()
    // Leaving the Collection page gives up a toast she did not act on, so it cannot reappear later.
    if (matches(collections.removalUndo)) collections.dismissRemovalUndo()
  })

  return { shown, visible, error, announcement, undo }
}
