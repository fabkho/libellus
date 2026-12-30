<script setup lang="ts">
// Which Book a waiting ebook file is (issue #131): matching found several
// Books in the Library that fit (two editions of one title), or a title
// without its author. The sheet shows the file (its own cover, title and
// author), then the candidates as rows with their covers; a tap links the
// file to that Book (one file per Book: one linked before is replaced).
import { fileAuthors, fileTitle } from '~/data/ebooks/match'
import type { LibraryEntry } from '~/data/library'
import { isComicFile, useEbooksStore } from '~/stores/ebooks'
import { comicFormatKeys, isComicLocalFormat } from '~/data/reader/comicFormat'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const { t } = useI18n()
const ebooks = useEbooksStore()

const open = computed({
  get: () => ebooks.choosing !== null,
  set: (value) => {
    if (!value) ebooks.choosing = null
  },
})
// Kept while the sheet slides away.
const record = shallowRef(ebooks.choosing)
watch(
  () => ebooks.choosing,
  (choosing) => {
    if (choosing) record.value = choosing
  },
)
const candidates = computed(() => (record.value ? ebooks.candidatesOf(record.value) : []))
const comicTitle = computed(() => {
  const item = record.value
  if (!item || !isComicFile(item)) return ''
  const keys = isComicLocalFormat(item.format) ? comicFormatKeys(item.format) : null
  return item.metadata.title || t(keys?.untitled ?? 'ebooks.pdfUntitled')
})

function pick(entry: LibraryEntry) {
  if (record.value) void ebooks.link(record.value, entry)
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    :title="t('ebooks.chooseSheet.title')"
    testid="ebookCandidates"
  >
    <div
      v-if="record"
      class="pt-xs pb-sm"
    >
      <UiBookLine
        :title="isComicFile(record) ? comicTitle : fileTitle(record.metadata) ?? record.name"
        :authors="isComicFile(record) ? [...(record.metadata.writers ?? []), ...(record.metadata.creators ?? [])] : fileAuthors(record.metadata)"
        :src="ebooks.coverOf(record)"
        whole
      />
      <ul class="mt-xs flex flex-col">
        <li
          v-for="entry in candidates"
          :key="entry.id"
        >
          <button
            type="button"
            class="flex min-h-(--size-touch) w-full items-center gap-inset rounded-md py-sm text-left active:bg-fill-strong"
            data-testid="ebookCandidates.candidate"
            @click="pick(entry)"
          >
            <UiCover
              decorative
              :title="entry.book.title"
              :authors="entry.book.authors"
              v-bind="coverImage(entry.book, 'sm', coverHosts)"
              :thumbhash="entry.book.coverThumbhash"
              :colors="entry.book.coverColors"
              size="sm"
            />
            <span class="flex min-w-0 flex-1 flex-col gap-xxs">
              <span class="book-title title-wrap text-body-large">{{ entry.book.title }}</span>
              <span class="truncate text-caption text-ink-muted">{{ formatAuthors(entry.book.authors, t('common.etAl')) }}</span>
              <span class="figures text-meta text-ink-faint">{{ [entry.book.year, entry.book.publisher].filter(Boolean).join(' · ') }}</span>
            </span>
            <UiIcon
              name="chevron"
              :size="15"
              bold
              class="text-ink-ghost"
            />
          </button>
        </li>
      </ul>
    </div>
  </UiSheet>
</template>
