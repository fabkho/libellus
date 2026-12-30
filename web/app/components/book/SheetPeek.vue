<script setup lang="ts">
// A lightweight adjacent Book card shown at the viewport edge behind the active Book sheet (docs/MOTION.md, Book sheet pager): the same cover-light surface and hero cover/title, no body, no actions and no focus. The full Book body swaps in when a swipe commits.
import { computed, watch } from 'vue'
import { useBookStore } from '~/stores/book'
import { useLibraryStore } from '~/stores/library'
import { useSearchStore } from '~/stores/search'
import { previewOf } from '~/utils/bookPreview'
import { sheetLightOf, sheetPoolOf } from '~/utils/bookSheetCompact'
import { clothOf } from '#layers/ui/app/utils/cloth'
import { coverImage, type CoverBook } from '~/utils/coverRef'

const props = defineProps<{ bookKey: string }>()

const books = useBookStore()
const library = useLibraryStore()
const search = useSearchStore()
const coverHosts = { ...useCoverHosts(), proxy: false }

type PeekBook = CoverBook & {
  title: string
  authors?: readonly string[]
  coverThumbhash?: string | null
  coverColors?: { dominant?: string | null, secondary?: string | null } | null
}

const light = computed(() => {
  const book = info.value
  if (!book) return null
  const cloth = book.coverUrl ? null : `var(--color-cloth${clothOf(book.title)})`
  return sheetLightOf(book.coverUrl ? (book.coverColors ?? null) : null, cloth)
})

const info = computed<PeekBook | null>(() => {
  const key = props.bookKey
  const entry = library.entryByKey.get(key)
  if (entry?.book) return entry.book as PeekBook
  const page = books.page(key)
  if (page?.book) return page.book as PeekBook
  const hit = [...search.own, ...search.others].find((candidate) => candidate.key === key)
  if (hit?.book) return hit.book as PeekBook
  const preview = previewOf(key)
  return preview ? preview : null
})

watch(
  () => props.bookKey,
  (key) => {
    if (key && !info.value) void books.load(key).catch(() => undefined)
  },
  { immediate: true },
)

const cover = computed(() => coverImage(info.value, 'xl', coverHosts))
const lightStyle = computed(() => {
  const tones = light.value
  if (!tones) return undefined
  return {
    ...sheetPoolOf(tones),
    '--book-sheet-jacket': tones.jacket,
    '--book-sheet-light': tones.light,
    '--book-sheet-jacket-quiet': tones.jacketQuiet,
    '--book-sheet-light-quiet': tones.lightQuiet,
  }
})
const authors = computed(() => info.value?.authors ?? [])
</script>

<template>
  <div
    class="book-sheet-surface book-sheet-peek-surface relative size-full"
    :class="light ? 'has-cover-light' : undefined"
    :style="lightStyle"
  >
    <div
      v-if="info"
      class="book-sheet-measure book-sheet-peek-measure relative flex flex-col items-center text-center"
    >
      <div class="book-sheet-peek-cover relative">
        <UiCover
          decorative
          :title="info.title"
          :authors="authors"
          v-bind="cover"
          :thumbhash="info.coverThumbhash ?? null"
          :colors="info.coverColors ?? null"
          size="xl"
        />
      </div>
      <p class="book-title book-sheet-peek-title mt-ml line-clamp-2">
        {{ info.title }}
      </p>
      <p
        v-if="authors.length"
        class="mt-xs text-subhead text-ink-muted"
      >
        {{ authors.join(', ') }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.book-sheet-peek-surface {
  --book-controls: calc(var(--spacing-md) + var(--size-touch) + var(--spacing-bar));
  --book-sheet-cover: min(var(--size-sheet-cover), 60vw);
  --size-cover-xl: var(--book-sheet-cover);
  padding: calc(var(--book-controls) + var(--spacing-ms)) var(--spacing-ml) 0;
  border-radius: var(--radius-book-sheet) var(--radius-book-sheet) 0 0;
  overflow: hidden;
}
.book-sheet-peek-measure {
  max-width: none;
}
.book-sheet-peek-cover {
  width: var(--book-sheet-cover);
  max-width: 100%;
  aspect-ratio: 2 / 3;
}
.book-sheet-peek-title {
  font-size: var(--text-sheet-title);
  line-height: var(--text-sheet-title--line-height);
  letter-spacing: var(--text-sheet-title--letter-spacing);
}
</style>
