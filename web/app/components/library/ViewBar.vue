<script setup lang="ts">
// The Library's active filters under the tabs row: removable chips and Clear, animating in and out
// with the list, plus the unified Filter & sort sheet (its sliders button lives in the tabs row,
// pages/library.vue). With no filter set this renders no flow content and no border/gap.
import type { EntryStatus, LibraryEntry } from '~/data/library'
import { activeFilters, type ActiveFilter, type GenreLookup, type ListView } from '~/data/libraryView'
import { useLibraryViewStore } from '~/stores/libraryView'

const props = defineProps<{ status: EntryStatus; view: ListView; entries: readonly LibraryEntry[]; genres: GenreLookup | null }>()
const filterOpen = defineModel<boolean>('filterOpen', { required: true })

const { t, n } = useI18n()
const views = useLibraryViewStore()

const chips = computed(() => activeFilters(props.status, props.view, { genres: props.genres !== null }))

/** The words of a chip, which is also what removes it says. */
function chipLabel({ facet, value }: ActiveFilter): string {
  switch (facet) {
    case 'status':
      return t(`library.view.status.${value}`)
    case 'author':
      return value
    case 'rating':
      return value === 'unrated' ? t('library.view.rating.unrated') : Number(value) === 20 ? t('library.view.rating.top') : t('library.view.rating.min', { stars: Number(value) / 4 })
    case 'year':
      return value || t('library.undated')
    case 'pages': {
      const { min, max } = props.view.pages
      if (min !== null && max !== null) return t('library.view.pages.chip', { min: n(min), max: n(max) })
      return min !== null ? t('library.view.pages.chipMin', { min: n(min) }) : t('library.view.pages.chipMax', { max: n(max ?? 0) })
    }
    case 'genre':
      return t(`genre.${value}`)
  }
}
</script>

<template>
  <!-- No border here on purpose: the row sits under the sticky tabs hairline and scrolls with the list. -->
  <UiListMotion
    tag="div"
    still
    class="view-chips-motion"
  >
    <div
      v-if="chips.length"
      class="flex min-h-(--size-touch) items-center gap-sm"
      data-testid="library.view.chips"
    >
      <TransitionGroup
        tag="ul"
        name="chip"
        class="chips flex min-w-0 flex-1 gap-sm overflow-x-auto"
        :aria-label="t('library.view.chipsLabel')"
      >
        <li
          v-for="chip in chips"
          :key="`${chip.facet}:${chip.value}`"
          class="shrink-0"
        >
          <button
            type="button"
            class="chip relative inline-flex h-(--size-button-sm) items-center gap-xs rounded-pill bg-fill px-md text-caption text-ink"
            :aria-label="t('library.view.removeChip', { name: chipLabel(chip) })"
            data-testid="library.view.chip"
            @click="views.remove(status, chip)"
          >
            {{ chipLabel(chip) }}
            <UiIcon
              name="close"
              :size="11"
              class="text-ink-faint"
            />
          </button>
        </li>
      </TransitionGroup>
      <UiButton
        tone="plain"
        size="sm"
        class="shrink-0"
        data-testid="library.view.clear"
        @click="views.clear(status)"
      >
        {{ t('library.view.clear') }}
      </UiButton>
    </div>
  </UiListMotion>

  <LibraryFilterSheet
    v-model:open="filterOpen"
    :status="status"
    :entries="entries"
    :view="view"
    :genres="genres"
    @apply="views.set(status, $event)"
  />
</template>

<style scoped>
/* The chips scroll sideways on a narrow screen without a bar; their touch target is the pill's height plus. */
.chips {
  scrollbar-width: none;
}
.chip::after {
  position: absolute;
  inset: 50% 0 auto;
  height: var(--size-touch);
  content: '';
  transform: translateY(-50%);
}
/* A chip joins or leaves with a quiet fade and lift, and its neighbours slide into place (Reduce Motion swaps). */
.chip-enter-active,
.chip-leave-active {
  transition:
    opacity var(--duration-quick) var(--ease-standard),
    transform var(--duration-quick) var(--ease-standard);
}
.chip-enter-from,
.chip-leave-to {
  opacity: 0;
  transform: translateY(var(--spacing-xxs)) scale(0.96);
}
.chip-move {
  transition: transform var(--duration-standard) var(--ease-standard);
}
</style>
