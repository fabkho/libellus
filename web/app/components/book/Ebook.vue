<script setup lang="ts">
// The Book's ebook on this device (issue #131), on the book page under its
// action: one quiet line, "Ebook · on this device" with the ebook icon, or
// "Ebook · missing" when the browser evicted the copy (a share or a scan of the
// same file brings it back). Nothing when no file is linked: the options sheet
// offers Add ebook (components/book/OptionsSheet.vue). While a picked file is
// taken in the line says so; a file that is not an EPUB, or no room to keep
// it, is said here too. A picked file that is clearly another book (its ISBN
// or title differs) is asked about in a sheet: "Another book?", the file's
// title and author, Link links it anyway. Read now is the page's own action
// while the Book is wanted or being read; on a finished or abandoned Book this
// line is the way in (`read`: "Ebook · on this device · Read").
import type { LibraryEntry } from '~/data/library'
import { useEbooksStore, isComicFile } from '~/stores/ebooks'
import { comicErrorKey, comicFormatKeys, comicReadinessKey, isComicLocalFormat } from '~/data/reader/comicFormat'
import { pageCountOf } from '~/data/progress'
import { useReaderStore } from '~/stores/reader'

const props = defineProps<{ entry: LibraryEntry; read?: boolean; frame?: 'sheet' | 'page' }>()
defineEmits<{ read: [] }>()

const { t } = useI18n()
const ebooks = useEbooksStore()
const online = useOnline()

const readerStore = useReaderStore()
const record = computed(() => ebooks.linkFor(props.entry))
const comic = computed(() => (record.value && isComicFile(record.value) ? record.value : null))
const comicKeys = computed(() => (comic.value && isComicLocalFormat(comic.value.format) ? comicFormatKeys(comic.value.format) : null))
const libraryPageCount = computed(() => {
  if (!comic.value) return null
  try {
    return pageCountOf(readerStore.current(props.entry.id) ?? props.entry)
  } catch {
    return pageCountOf(props.entry)
  }
})
const approxProgress = computed(() => {
  const item = comic.value
  const library = libraryPageCount.value
  if (!item || !library || library <= 0 || library === item.pageCount) return null
  return { file: item.pageCount, library }
})
const missing = computed(() => Boolean(record.value && ebooks.missingOf(record.value)))
const readiness = computed(() => {
  const item = comic.value
  if (!item) return null
  const state = ebooks.comicReadinessOf(item) ?? { state: missing.value ? 'missing_copy' : 'missing_assets', copyPresent: !missing.value, offlineReady: false }
  return { state: state.state, offlineReady: state.offlineReady, label: t(comicReadinessKey(state.state)) }
})
watch(
  [record, online],
  ([item]) => {
    if (item && isComicFile(item) && !ebooks.missingOf(item)) void ebooks.refreshComicReadinessOf(item)
  },
  { immediate: true },
)
const mine = computed(() => ebooks.pickedFor === props.entry.id)
const adding = computed(() => mine.value && ebooks.busy?.source === 'picker')
const failed = computed(() => {
  const code = ebooks.error
  if (!mine.value || !code) return null
  if (code === 'not_epub' || code === 'storage' || code === 'storage_unavailable') return { key: `ebooks.error.${code}` }
  return { key: comicErrorKey(code) }
})

const asking = computed({
  get: () => ebooks.question?.entry.id === props.entry.id,
  set: (value) => {
    if (!value) ebooks.cancelPick()
  },
})
// Kept while the sheet slides away.
const asked = ref<{ title: string | null; authors: string[] } | null>(null)
watch(
  () => ebooks.question,
  (question) => {
    if (question?.entry.id === props.entry.id) asked.value = { title: question.title, authors: question.authors }
  },
)
</script>

<template>
  <p
    v-if="adding"
    class="flex items-center justify-center gap-xs text-center text-caption text-ink-faint"
    :class="frame === 'sheet' ? 'sheet-ebook' : 'mt-ms'"
    role="status"
    data-testid="book.ebookAdding"
  >
    <UiSpinner :size="14" />
    <span>{{ t(ebooks.busy?.format === 'pdf' ? 'comics.preparing' : 'bookEbook.adding') }}</span>
  </p>
  <p
    v-else-if="failed"
    class="text-center text-caption text-error"
    :class="frame === 'sheet' ? 'sheet-ebook' : 'mt-ms'"
    role="alert"
    data-testid="book.ebookError"
  >
    {{ t(failed.key) }}
  </p>
  <template v-else-if="record">
    <p
      class="flex items-center justify-center gap-xs text-caption"
      :class="[missing ? 'text-error' : 'text-ink-faint', frame === 'sheet' ? 'sheet-ebook' : 'mt-ms']"
      data-testid="book.ebook"
      :data-missing="missing || undefined"
    >
      <UiIcon
        name="ebook"
        :size="14"
      />
      <span v-if="comic">{{ missing ? t(comicKeys?.missing ?? 'bookEbook.pdfMissing') : t(comicKeys?.line ?? 'bookEbook.pdfLine') }}</span>
      <span v-else>{{ missing ? t('bookEbook.missing') : t('bookEbook.line') }}</span>
      <template v-if="comic && readiness && !missing">
        <span
          class="text-ink-ghost"
          aria-hidden="true"
        >·</span>
        <span
          :class="readiness.offlineReady ? 'text-ink-faint' : 'text-error'"
          data-testid="book.ebookReadiness"
          :data-ready="readiness.offlineReady || undefined"
        >{{ readiness.label }}</span>
      </template>
      <template v-if="read && !missing">
        <span
          class="text-ink-ghost"
          aria-hidden="true"
        >·</span>
        <button
          type="button"
          class="relative font-medium after:absolute after:-inset-ms after:content-['']"
          :class="frame === 'sheet' ? 'text-accent-ink' : 'text-accent'"
          data-testid="book.ebookRead"
          @click="$emit('read')"
        >
          {{ t('book.read') }}
        </button>
      </template>
    </p>
    <p
      v-if="comic && !missing && approxProgress"
      class="mt-xxs text-center text-meta text-ink-faint"
      data-testid="book.ebookApprox"
    >
      {{ t('bookEbook.approxProgress', approxProgress) }}
    </p>
    <p
      v-if="missing"
      class="mt-xxs text-center text-meta text-ink-faint"
      data-testid="book.ebookMissingHint"
    >
      {{ comic ? t('bookEbook.comicMissingHint') : t('bookEbook.missingHint') }}
    </p>
  </template>

  <UiSheet
    v-model:open="asking"
    :title="t('bookEbook.another.title')"
    :action="t('bookEbook.another.action')"
    testid="ebookAnother"
    @action="ebooks.confirmPick()"
  >
    <div class="pt-xs pb-sm">
      <UiBookLine
        v-if="asked"
        :title="asked.title || t('ebooks.untitled')"
        :authors="asked.authors"
      />
      <p
        class="mt-sm text-subhead text-ink-muted"
        data-testid="ebookAnother.text"
      >
        {{ t('bookEbook.another.text', { title: asked?.title || t('ebooks.untitled') }) }}
      </p>
    </div>
  </UiSheet>
</template>

<style scoped>
/* Cover light (sheet frame): the ebook line sits inside the reading card, under its actions. */
.sheet-ebook {
  margin-top: var(--spacing-sm);
}
</style>
