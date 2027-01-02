<script setup lang="ts">
// Contents for the PDF comic reader: a bottom sheet over the page, the PDF's
// bookmarks/outline flattened into chapter rows. The current chapter is lit,
// earlier ones are muted, and a tap jumps to that page and closes the sheet.
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import type { DocumentOutlineItem } from '@libellus/reader-engine/types'
import { formatComicWords, type ComicReaderWords } from './words'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  outline: readonly DocumentOutlineItem[]
  title: string
  currentPage: number
  pageCount: number
  words: ComicReaderWords
}>()
const emit = defineEmits<{ jump: [page: number] }>()

const list = useTemplateRef<HTMLElement>('list')

const pageLine = computed(() =>
  formatComicWords(props.words.pageSingle, {
    page: Math.min(props.pageCount, Math.max(1, props.currentPage + 1)),
    count: props.pageCount,
  }),
)

const currentIndex = computed(() => {
  let index = -1
  props.outline.forEach((item, i) => {
    if (item.page <= props.currentPage) index = i
  })
  return index
})

function pageLabel(item: DocumentOutlineItem): string {
  return formatComicWords(props.words.contentsPage, { page: item.page + 1 })
}

function pick(item: DocumentOutlineItem) {
  emit('jump', item.page)
  open.value = false
}

watch(open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  list.value?.querySelector('[data-current]')?.scrollIntoView?.({ block: 'center' })
})
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="words.contents"
    testid="comic.contentsSheet"
  >
    <div class="mb-sm min-w-0 px-xs">
      <p
        class="book-title title-wrap text-callout"
        data-testid="comic.contentsSheet.title"
      >
        {{ title }}
      </p>
      <p
        class="figures mt-xxs truncate text-meta text-ink-faint"
        data-testid="comic.contentsSheet.page"
      >
        {{ pageLine }}
      </p>
    </div>
    <ol
      ref="list"
      class="-mx-ml"
      data-testid="comic.contentsSheet.list"
    >
      <li
        v-for="(item, i) in outline"
        :key="`${item.page}-${item.depth}-${i}`"
      >
        <button
          type="button"
          class="relative flex min-h-(--size-row) w-full items-center gap-ms px-ml py-sm text-left not-disabled:hover:bg-fill active:bg-fill-strong"
          :style="{ paddingLeft: `calc(var(--spacing-ml) + ${item.depth} * var(--spacing-md))` }"
          :data-current="i === currentIndex || undefined"
          :data-testid="`comic.contentsSheet.item.${i}`"
          @click="pick(item)"
        >
          <span
            class="lamp shrink-0"
            :class="i === currentIndex && 'on'"
            aria-hidden="true"
          />
          <span
            class="book-title min-w-0 flex-1 text-callout"
            :class="i < currentIndex ? 'text-ink-muted' : 'text-ink'"
          >{{ item.label }}</span>
          <span class="figures shrink-0 text-meta text-ink-faint">{{ pageLabel(item) }}</span>
        </button>
      </li>
      <li
        v-if="!outline.length"
        class="px-ml py-md text-subhead text-ink-muted"
        data-testid="comic.contentsSheet.none"
      >
        {{ words.contentsNone }}
      </li>
    </ol>
  </UiSheet>
</template>

<style scoped>
.lamp {
  width: var(--spacing-xs);
  height: var(--spacing-xs);
  border-radius: var(--radius-pill);
  background: transparent;
}
.lamp.on {
  background: var(--color-accent);
  box-shadow: 0 0 var(--spacing-sm) var(--spacing-xxs) color-mix(in srgb, var(--color-accent) 45%, transparent);
}
</style>
