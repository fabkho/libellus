<script setup lang="ts">
// The Book's series line, under the author: the series name first and "Book 2" after it (most specific series: City Watch before Discworld), "Book 2.5" for a novella, or the series name alone with no place. A tap opens the series sheet with neighbours and her statuses, where she can correct it. Asked for once the page shows and kept on the device (offline too); the page holds its place while the cover flies; nothing when no series; owns its sheets.
import type { LibraryEntry } from '~/data/library'
import type { SeriesLine } from '~/utils/enrich'
import { useSeriesStore } from '~/stores/series'

const props = defineProps<{
  bookId: string | null
  entry: LibraryEntry | null
  /** Where the list that opened the sheet said the Book stands (Home's "Book 2 of 9 · The Expanse"): the line until the Book's own is read. */
  preview?: SeriesLine | null
}>()

const { t } = useI18n()
const series = useSeriesStore()

const peeking = useBookPeek()
if (!peeking) onMounted(() =>
  watch(
    () => props.bookId,
    (id) => id && void series.loadForBook(id),
    { immediate: true },
  ),
)

const place = computed(() => (props.bookId ? series.ofBook(props.bookId)?.series[0] : undefined))
// What arrives late waits for the cover's flight (useAfterMotion): the line is there in the first frame when the device has it.
const line = useAfterMotion(() => seriesLine(place.value) ?? props.preview ?? null)
const where = computed(() => {
  const l = line.value
  if (!l?.position) return null
  return t('series.book', { n: l.position })
})

function open() {
  if (place.value && props.bookId) series.openSheet(place.value.id, props.bookId)
}
</script>

<template>
  <Transition name="book-detail">
    <p
      v-if="line"
      class="sheet-series-row flex justify-center"
    >
      <!-- The list's word for it, before the series is read: the same line, with nothing to open yet. -->
      <span
        v-if="!place"
        class="series sheet-series -my-xs inline-flex max-w-full py-xs min-w-0 items-center gap-xs text-caption text-ink-muted"
        data-testid="book.seriesPreview"
      >
        <span class="truncate">
          <span>{{ line.name }}</span>
          <template v-if="where">{{ ' · ' }}</template>
          <span v-if="where">{{ where }}</span>
        </span>
        <UiIcon
          name="chevron"
          :size="13"
          class="shrink-0 text-ink-faint"
        />
      </span>
      <button
        v-else
        type="button"
        class="series sheet-series -my-xs inline-flex max-w-full py-xs min-w-0 items-center gap-xs text-caption text-ink-muted"
        data-testid="book.series"
        @click="open"
      >
        <span class="truncate">
          <span data-testid="book.seriesName">{{ line.name }}</span>
          <template v-if="where">{{ ' · ' }}</template>
          <span
            v-if="where"
            data-testid="book.seriesPlace"
          >{{ where }}</span>
        </span>
        <UiIcon
          name="chevron"
          :size="13"
          class="shrink-0 text-ink-faint"
        />
      </button>
    </p>
  </Transition>
  <template v-if="!peeking">
    <SeriesSheet :entry="entry" />
    <SeriesEditSheet />
  </template>
</template>

<style scoped>
/* One line of small text, padded past the 24 px a target must be (the margins take it back); its touch
   target stays 44 px without moving what is around it. */
.series {
  position: relative;
}
.series::after {
  position: absolute;
  inset: calc((var(--text-caption--line-height) + 2 * var(--spacing-xs) - var(--size-touch)) / 2) 0;
  content: '';
}

/* Cover light: the mock's centred 24 px series line under the author, name first. */
.sheet-series-row .sheet-series {
  margin-block: 0;
  padding-block: 0;
  gap: var(--spacing-xxs);
  min-height: calc(var(--spacing-ms) * 2);
}
</style>
