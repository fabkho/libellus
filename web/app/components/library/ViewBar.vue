<script setup lang="ts">
// The Library's active filters under the tabs row: removable chips and Clear, plus the Filter and
// Sort sheets (their round buttons live in that row, pages/library.vue). With no filter set this
// renders no flow content, so there is no gap above the list.
import type { EntryStatus, LibraryEntry } from '~/data/library'
import { activeFilters, type ActiveFilter, type GenreLookup, type ListView } from '~/data/libraryView'
import { useLibraryViewStore } from '~/stores/libraryView'

const props = defineProps<{ status: EntryStatus; view: ListView; entries: readonly LibraryEntry[]; genres: GenreLookup | null }>()
const filterOpen = defineModel<boolean>('filterOpen', { required: true })
const sortOpen = defineModel<boolean>('sortOpen', { required: true })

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
  <div
    v-if="chips.length"
    class="flex items-center gap-sm pt-md"
    data-testid="library.view.chips"
  >
    <ul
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
    </ul>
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

  <LibraryFilterSheet
    v-model:open="filterOpen"
    :status="status"
    :entries="entries"
    :view="view"
    :genres="genres"
    @apply="views.set(status, $event)"
  />
  <LibrarySortSheet
    v-model:open="sortOpen"
    :status="status"
    :sort="view.sort"
    @choose="views.setSort(status, $event)"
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
</style>
