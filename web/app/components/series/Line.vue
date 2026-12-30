<script setup lang="ts">
// The Book page's series line (#167), right under the author: "Book 2 of 9 ·
// The Expanse" (the most specific series the Book is in: City Watch before
// Discworld), or "Book 2.5 · …" for a novella between two, or the series'
// name alone where it gives no place. A tap opens the series sheet with its
// neighbours and her statuses, from which she can correct it. Asked for once
// the page shows and kept on the device, so it is there at once (offline too)
// the next time. The page holds the line's place while it waits for the
// cover's flight. Nothing for a Book in no series. Owns its sheets, so the
// page only places this line.
import type { LibraryEntry } from '~/data/library'
import type { SeriesLine } from '~/utils/enrich'
import { useSeriesStore } from '~/stores/series'

const props = defineProps<{
  bookId: string | null
  entry: LibraryEntry | null
  /** Where the list that opened the page said the Book stands (Home's "Book 2 of 9 · The Expanse"): the line until the page's own is read. */
  preview?: SeriesLine | null
  /** Page keeps "Book 2 of 9 · The Expanse"; sheet draws the mock's "The Expanse · Book 2". */
  frame?: 'sheet' | 'page'
}>()

const { t } = useI18n()
const series = useSeriesStore()

onMounted(() =>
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
  if (props.frame === 'sheet') return t('series.book', { n: l.position })
  return l.count ? t('series.bookOf', { n: l.position, count: l.count }) : t('series.book', { n: l.position })
})

function open() {
  if (place.value && props.bookId) series.openSheet(place.value.id, props.bookId)
}
</script>

<template>
  <Transition name="book-detail">
    <p
      v-if="line"
      class="flex justify-center"
      :class="frame === 'sheet' ? 'sheet-series-row' : 'pt-xs'"
    >
      <!-- The list's word for it, before the series is read: the same line, with nothing to open yet. -->
      <span
        v-if="!place"
        class="series -my-xs inline-flex max-w-full py-xs min-w-0 items-center gap-xs text-caption text-ink-muted"
        :class="frame === 'sheet' && 'sheet-series'"
        data-testid="book.seriesPreview"
      >
        <span class="truncate">
          <template v-if="frame === 'sheet'">
            <span>{{ line.name }}</span>
            <template v-if="where">{{ ' · ' }}</template>
            <span v-if="where">{{ where }}</span>
          </template>
          <template v-else>
            <span v-if="where">{{ where }}</span>
            <template v-if="where">{{ ' · ' }}</template>
            <span>{{ line.name }}</span>
          </template>
        </span>
        <UiIcon
          name="chevron"
          :size="frame === 'sheet' ? 13 : 12"
          class="shrink-0 text-ink-faint"
        />
      </span>
      <button
        v-else
        type="button"
        class="series -my-xs inline-flex max-w-full py-xs min-w-0 items-center gap-xs text-caption text-ink-muted"
        :class="frame === 'sheet' && 'sheet-series'"
        data-testid="book.series"
        @click="open"
      >
        <span class="truncate">
          <template v-if="frame === 'sheet'">
            <span data-testid="book.seriesName">{{ line.name }}</span>
            <template v-if="where">{{ ' · ' }}</template>
            <span
              v-if="where"
              data-testid="book.seriesPlace"
            >{{ where }}</span>
          </template>
          <template v-else>
            <span
              v-if="where"
              data-testid="book.seriesPlace"
            >{{ where }}</span>
            <template v-if="where">{{ ' · ' }}</template>
            <span data-testid="book.seriesName">{{ line.name }}</span>
          </template>
        </span>
        <UiIcon
          name="chevron"
          :size="frame === 'sheet' ? 13 : 12"
          class="shrink-0 text-ink-faint"
        />
      </button>
    </p>
  </Transition>
  <SeriesSheet :entry="entry" />
  <SeriesEditSheet />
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

/* Sheet frame (Cover light): the mock's centred 24 px series line under the author, name first. */
.sheet-series-row .sheet-series {
  margin-block: 0;
  padding-block: 0;
  gap: var(--spacing-xxs);
  min-height: calc(var(--spacing-ms) * 2);
}
</style>
