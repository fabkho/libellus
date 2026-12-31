<script setup lang="ts">
// Keep the jacket warm at the edge. Once the drag picks a direction, render the
// same first screen as the live sheet, without a second detail controller.
import { useBookStore } from '~/stores/book'
import { useEbooksStore } from '~/stores/ebooks'
import { useLibraryStore } from '~/stores/library'
import { useSearchStore } from '~/stores/search'
import { previewOf } from '~/utils/bookPreview'
import { sheetLightOf, sheetPoolOf } from '~/utils/bookSheetCompact'
import { clothOf } from '#layers/ui/app/utils/cloth'
import { coverImage } from '~/utils/coverRef'
import { useSheetCoverFit } from './bookSheetCoverFit'

const props = defineProps<{ bookKey: string; revealed: boolean }>()
provideBookPeek()
const { t } = useI18n()
const online = useOnline()
const books = useBookStore()
const library = useLibraryStore()
const search = useSearchStore()
const ebooks = useEbooksStore()
const coverHosts = { ...useCoverHosts(), proxy: false }
const page = computed(() => books.page(props.bookKey))
const entry = computed(() => library.entryByKey.get(props.bookKey) ?? page.value?.entry ?? null)
const book = computed(() => entry.value?.book ?? page.value?.book ?? search.seenBook(props.bookKey))
const preview = computed(() => book.value ? null : previewOf(props.bookKey))
const hero = computed(() => book.value ?? preview.value)
const catalogueId = computed(() => book.value && 'id' in book.value ? book.value.id : null)
const identity = computed(() => book.value?.isbn13 ?? catalogueId.value ?? preview.value?.identity ?? hero.value?.title)
const fallback = ref(false)
const heroCoverEl = useTemplateRef<HTMLElement>('heroCoverEl')
const { coverFitStyle, onCoverLoad } = useSheetCoverFit(
  () => (fallback.value || !hero.value ? null : `${identity.value}\0${hero.value.coverUrl ?? ''}`),
  heroCoverEl,
)
const lightStyle = computed(() => {
  const info = hero.value
  if (!info) return undefined
  const light = sheetLightOf(fallback.value ? null : info.coverColors ?? null, `var(--color-cloth${clothOf(info.title)})`)
  if (!light) return undefined
  return {
    ...sheetPoolOf(light),
    '--book-sheet-jacket': light.jacket,
    '--book-sheet-light': light.light,
    '--book-sheet-jacket-quiet': light.jacketQuiet,
    '--book-sheet-light-quiet': light.lightQuiet,
  }
})
const readingDays = useReadingDays(() => (props.revealed && entry.value?.status === 'reading' ? entry.value : null))
const ebook = computed(() => {
  const file = ebooks.linkFor(entry.value)
  return file && !ebooks.missingOf(file) ? file : null
})
const description = computed(() => book.value ? library.descriptionOf(book.value) ?? search.seenBook(props.bookKey)?.description ?? '' : '')

// The same deduplicated read as a press on a row. A held Book is available
// synchronously; the description can arrive while the card is still moving.
watch(() => props.revealed, (revealed) => {
  if (revealed || !hero.value) books.prefetch(props.bookKey)
}, { immediate: true })
</script>

<template>
  <div
    class="book-sheet-surface book-sheet-peek-surface relative"
    :class="{ 'has-cover-light': lightStyle }"
    :style="lightStyle"
  >
    <UiSheetHeader
      v-if="revealed"
      class="book-sheet-peek-reveal"
      testid="book.sheet.peek"
      :title="hero?.title ?? ''"
      tone="glass"
    >
      <template #actions>
        <UiRoundButton
          v-if="book && (online || entry)"
          icon="plus"
          :label="t('collections.addTo')"
        />
        <UiRoundButton
          v-if="book"
          icon="more"
          :label="t('book.options')"
        />
      </template>
    </UiSheetHeader>
    <div
      v-if="hero"
      class="book-sheet-measure relative"
    >
      <div class="sheet-hero relative flex flex-col items-center text-center">
        <div
          ref="heroCoverEl"
          class="sheet-cover-box relative"
          :style="coverFitStyle"
          @load.capture="onCoverLoad"
        >
          <UiCover
            class="book-sheet-cover-art"
            decorative
            :title="hero.title"
            :authors="hero.authors"
            v-bind="coverImage(hero, 'xl', coverHosts)"
            :identity="identity"
            :thumbhash="hero.coverThumbhash"
            :colors="hero.coverColors"
            size="xl"
            glow
            eager
            @fallback="fallback = $event"
          />
        </div>
        <template v-if="revealed">
          <p class="book-sheet-peek-reveal sheet-hero-title book-title max-w-full text-balance wrap-anywhere line-clamp-3">
            {{ hero.title }}
          </p>
          <AuthorLine
            class="book-sheet-peek-reveal mt-xs max-w-full"
            frame="sheet"
            :names="hero.authors"
            :book-id="catalogueId"
            :work-key="book?.openLibraryWorkKey"
            :author-keys="book?.authorKeys"
          />
          <BookHeroMetadata
            class="book-sheet-peek-reveal"
            :page-key="bookKey"
            :book="book"
            :entry="entry"
            :preview="preview"
            frame="sheet"
          />
        </template>
      </div>
      <div
        v-if="revealed"
        class="book-sheet-peek-reveal"
      >
        <BookDetailActions
          :book="book"
          :entry="entry"
          :loading="!book"
          :arriving="false"
          :ebook="ebook"
          :read-failed="false"
          :update-offered="false"
          :recovering="false"
          :view="readingDays"
          frame="sheet"
        />
        <div class="book-sheet-page">
          <BookDetailAbout
            :book="book"
            :entry="entry"
            :description="description"
            :about-loading="!book || Boolean(!description && online && entry && !library.descriptionKnown(entry.book.id))"
            :about-arriving="false"
            :book-key="bookKey"
            frame="sheet"
          />
          <BookActionPair v-if="book">
            <NotesBookSection :book="book" />
            <TogetherBookRow
              :book="book"
              :entry="entry"
            />
          </BookActionPair>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.book-sheet-peek-surface {
  --book-controls: calc(var(--spacing-md) + var(--size-touch) + var(--spacing-bar));
}
.book-sheet-peek-surface :deep(.sheet-header h2) {
  opacity: 0;
}
</style>
