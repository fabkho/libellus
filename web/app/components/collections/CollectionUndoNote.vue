<script setup lang="ts">
// A Collection entry just removed: a pill above the tab bar says "Removed {title} from {name}" with Undo for 5 s (a polite status, like LinkNote). Undo restores the exact place; a refusal stays as a quiet alert, offline keeps the toast and button for retry. Leaving the page drops a pending Undo so it never returns stale.
import { useCollectionsStore } from '~/stores/collections'

const props = defineProps<{ collectionId: string }>()

const { t } = useI18n()
const collections = useCollectionsStore()
const modalShown = useModalShown()
const { shown, visible, error, announcement, undo } = useCollectionUndoNote(() => props.collectionId, collections, {
  restoredMessage: (pending) => t('collection.restored', { title: pending.title, name: pending.collectionName }),
  paused: () => modalShown.value,
})

function onUndo() {
  if (collections.undoing) return
  void undo()
}
</script>

<template>
  <div class="place pointer-events-none fixed inset-x-ms z-30 mx-auto flex max-w-(--size-max-content) flex-col items-center gap-xs">
    <Transition name="note">
      <div
        v-if="visible && shown"
        role="status"
        data-testid="collectionUndo"
        class="pointer-events-auto flex min-h-(--size-button) max-w-full items-center gap-sm rounded-pill bg-surface-raised py-xs pr-xs pl-md text-subhead shadow-raised edge"
      >
        <UiIcon
          name="minus"
          :size="15"
          class="shrink-0 text-ink-faint"
        />
        <span
          class="min-w-0 line-clamp-2 wrap-anywhere text-ink"
          data-testid="collectionUndo.message"
        >{{ t('collection.removed', { title: shown.title, name: shown.collectionName }) }}</span>
        <UiButton
          tone="plain"
          size="sm"
          :disabled="collections.undoing"
          :aria-busy="collections.undoing || undefined"
          data-testid="collectionUndo.undo"
          @click="onUndo"
        >
          {{ collections.undoing ? t('collection.undoing') : t('collection.undo') }}
        </UiButton>
      </div>
    </Transition>
    <Transition name="note">
      <p
        v-if="error"
        role="alert"
        data-testid="collectionUndo.error"
        class="pointer-events-none max-w-full rounded-md bg-surface-raised px-md py-xs text-center text-caption text-error shadow-raised edge"
      >
        {{ t(`collections.error.${error}`) }}
      </p>
    </Transition>
    <p
      class="sr-only"
      aria-live="polite"
      data-testid="collectionUndo.announcement"
    >
      {{ announcement }}
    </p>
  </div>
</template>

<style scoped>
/* Above the tab bar, where it floats (or would). */
.place {
  bottom: calc(var(--float-bottom) + var(--size-tab-bar) + var(--spacing-sm) - var(--viewport-pan, 0px));
}

.note-enter-active {
  transition:
    opacity var(--duration-standard) var(--ease-standard),
    translate var(--duration-standard) var(--ease-standard);
}
.note-leave-active {
  transition: opacity var(--duration-exit) var(--ease-exit);
}
.note-enter-from {
  opacity: 0;
  translate: 0 var(--spacing-sm);
}
.note-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .note-enter-active,
  .note-leave-active {
    transition: none;
  }
}
</style>
