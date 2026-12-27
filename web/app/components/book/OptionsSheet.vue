<script setup lang="ts">
// The book page's options (D's ⋯ in the top bar; issue #11). On every Book
// page: Change edition (issue #41, opens its sheet; for a Book that is not in
// the Library it only looks at the other editions, nothing is saved, and it is
// the one row such a Book has). For a Book in the Library also Share, Hide,
// Series, the ebook and Remove from Library. Remove does not act at
// once: the confirmation says what goes with it (the Book's reads and its
// places on collections; the collections stay), and only its button removes.
// `removed` fires once the entry is gone, so the page can leave the Book. The
// page keeps this mounted when the entry is gone (`entry` is null then), or the
// event would be lost with the component.
//
// The Book's ebook on this device (issue #131): Add ebook (the platform's file
// picker, an EPUB; it is linked to this Book, after a question when it is clearly
// another book: components/book/Ebook.vue), or, once one is linked, Replace ebook
// file and Unlink ebook (behind a Confirm: the copy on this device is deleted,
// the Book stays). The picker is a native file input laid over the row, so the
// tap itself opens it (as UiDateRow does with the date picker); the sheet closes
// once a file is chosen. Offered where the browser can keep files.
//
// Series (issue #167): her correction of the Book's series and place in it
// (components/series/EditSheet.vue), for a Book with no series line to tap.
//
// Share (issue #171): the Book's card on her reading page, in its own sheet
// (SharingBookSheet: with or without her review, the link to share or copy).
import type { Book, BookSnapshot } from '~/data/books'
import type { LibraryEntry, LibraryErrorCode } from '~/data/library'
import { useEbooksStore, isComicFile } from '~/stores/ebooks'
import { comicErrorKey, comicFormatKeys, isComicLocalFormat } from '~/data/reader/comicFormat'
import { useEditionStore } from '~/stores/edition'
import { useHistoryStore } from '~/stores/history'
import { useSeriesStore } from '~/stores/series'
import { useLibraryStore } from '~/stores/library'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

// `shown` is the Book the page shows; `page` its address, which a look at another edition belongs to.
const props = defineProps<{ entry: LibraryEntry | null; shown: Book | BookSnapshot; page: string }>()
const emit = defineEmits<{ removed: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const history = useHistoryStore()
const edition = useEditionStore()
// Changing the edition looks editions up: offline the row says so instead (#15).
// Removing works offline too: it waits to sync (#93).
const online = useOnline()

const confirming = computed({
  get: () => history.removing !== null,
  set: (value) => {
    if (!value) history.cancelRemove()
  },
})

// Kept while the sheet and the question slide away, so the book line and the
// question's title do not empty mid-exit.
const book = ref<Book | BookSnapshot | null>(props.entry?.book ?? props.shown)
watch(
  () => props.entry?.book ?? props.shown,
  (shown) => {
    if (shown) book.value = shown
  },
  { immediate: true },
)
const title = computed(() => book.value?.title ?? '')

const sharing = ref(false)
function share() {
  if (!props.entry) return
  open.value = false
  sharing.value = true
}

// A Book that is not in her Library opens the same sheet to look at its editions (nothing is saved).
function changeEdition() {
  open.value = false
  if (props.entry) edition.open(props.entry)
  else edition.browse(props.page, props.shown)
}

const series = useSeriesStore()
function editSeries() {
  if (!props.entry) return
  open.value = false
  series.openEdit(props.entry.id, props.entry.book.id)
}

function ask() {
  if (!props.entry) return
  open.value = false
  history.askRemove(props.entry)
}

const library = useLibraryStore()
// Hiding waits in the outbox offline, like Finish and Remove, and a queued write the database
// refuses later is reported by the sync sheet. A call answered right here (the Book was removed on
// another device, say) is refused in this sheet: the switch does not flip, and the line says why.
// One call at a time, so a quick second tap cannot leave the older answer last.
const hiding = ref(false)
const hideError = ref<LibraryErrorCode | null>(null)
async function hide(on: boolean) {
  if (!props.entry || hiding.value) return
  hiding.value = true
  hideError.value = null
  try {
    const result = await library.setHidden(props.entry, on)
    if ('error' in result) hideError.value = result.error
  } finally {
    hiding.value = false
  }
}
watch(open, (isOpen) => isOpen && (hideError.value = null))

async function remove() {
  if (await history.confirmRemove()) emit('removed')
}

const ebooks = useEbooksStore()
const ebook = computed(() => ebooks.linkFor(props.entry))
const comic = computed(() => (ebook.value && isComicFile(ebook.value) ? ebook.value : null))
const imageSet = computed(() => Boolean(comic.value && comic.value.format === 'images'))
const preparing = computed(() => Boolean(comic.value && ebooks.comicPrepareBusy === comic.value.id))
const directorySupported = typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input')
// Kept while the question slides away, like the book line above.
const ebookName = ref('')
const unlinking = ref(false)

function picked(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  // Emptied at once, so choosing the same file again is a change too.
  field.value = ''
  if (!file || !props.entry) return
  const entry = props.entry
  open.value = false
  void ebooks.addForBook(file, entry).catch(() => {
    // Store boundary already maps failures; this guards the caller if the store itself ever rejects.
    ebooks.pickedFor = entry.id
    ebooks.error = 'unavailable'
    ebooks.busy = null
  })
}

function pickedImages(event: Event) {
  const field = event.target as HTMLInputElement
  const files = Array.from(field.files ?? [])
  // Emptied at once, so choosing the same files again is a change too.
  field.value = ''
  if (!files.length || !props.entry) return
  open.value = false
  ebooks.pickImageSet(files, props.entry)
}

function askUnlink() {
  const linked = ebook.value
  if (!linked) return
  if (isComicFile(linked)) {
    const keys = isComicLocalFormat(linked.format) ? comicFormatKeys(linked.format) : null
    ebookName.value = linked.metadata.title || (keys ? t(keys.name) : t('ebooks.pdfName'))
  } else ebookName.value = linked.name
  open.value = false
  unlinking.value = true
}

async function prepareOffline() {
  if (comic.value) await ebooks.prepareComicOffline(comic.value)
}

async function unlink() {
  if (ebook.value) await ebooks.unlink(ebook.value)
  unlinking.value = false
}
</script>

<template>
  <UiSheet v-model:open="open" :title="t('bookOptions.title')" testid="bookOptions">
    <div class="pt-xs pb-sm">
      <UiBookLine
        v-if="book"
        :title="book.title"
        :authors="book.authors"
        v-bind="coverImage(book, 'xs', coverHosts)"
        :thumbhash="book.coverThumbhash"
        :colors="book.coverColors"
      />
      <UiRowGroup>
        <UiRow v-if="entry" as="button" icon="share" :label="t('bookOptions.share')" data-testid="bookOptions.share" @click="share" />
        <UiSwitchRow
          v-if="entry"
          :model-value="entry.hidden ?? false"
          icon="lock"
          :label="t('bookOptions.hide')"
          testid="bookOptions.hide"
          :disabled="hiding"
          @update:model-value="hide"
        />
        <UiRow
          as="button"
          icon="stack"
          :label="t('book.edition.open')"
          :value="online ? undefined : t('common.offline')"
          :disabled="!online"
          class="disabled:opacity-50"
          data-testid="bookOptions.changeEdition"
          @click="changeEdition"
        />
        <!-- Her correction of the Book's series (#167): the edit sheet lives with the page's series line. -->
        <UiRow v-if="entry" as="button" icon="pencil" :label="t('series.optionsRow')" data-testid="bookOptions.series" @click="editSeries" />
        <template v-if="ebooks.supported && entry">
          <UiRow
            icon="ebook"
            :label="ebook ? t('bookOptions.replaceEbook') : t('bookOptions.addEbook')"
            class="not-disabled:hover:bg-fill active:bg-fill-strong"
            data-testid="bookOptions.ebookRow"
          >
            <input
              type="file"
              accept=".epub,application/epub+zip,.pdf,application/pdf,.cbz,application/vnd.comicbook+zip,application/x-cbz,application/zip"
              class="absolute inset-0 size-full cursor-pointer opacity-0"
              :aria-label="ebook ? t('bookOptions.replaceEbook') : t('bookOptions.addEbook')"
              :data-testid="ebook ? 'bookOptions.replaceEbook' : 'bookOptions.addEbook'"
              @change="picked"
            />
          </UiRow>
          <UiRow
            icon="ebook"
            :label="imageSet ? t('bookOptions.replaceImageSet') : t('bookOptions.addImageSet')"
            class="not-disabled:hover:bg-fill active:bg-fill-strong"
            data-testid="bookOptions.imageSetRow"
          >
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              class="absolute inset-0 size-full cursor-pointer opacity-0"
              :aria-label="imageSet ? t('bookOptions.replaceImageSet') : t('bookOptions.addImageSet')"
              :data-testid="imageSet ? 'bookOptions.replaceImageSet' : 'bookOptions.addImageSet'"
              @change="pickedImages"
            />
          </UiRow>
          <UiRow
            v-if="directorySupported"
            icon="ebook"
            :label="imageSet ? t('bookOptions.replaceImageFolder') : t('bookOptions.addImageFolder')"
            class="not-disabled:hover:bg-fill active:bg-fill-strong"
            data-testid="bookOptions.imageFolderRow"
          >
            <input
              type="file"
              webkitdirectory
              multiple
              class="absolute inset-0 size-full cursor-pointer opacity-0"
              :aria-label="imageSet ? t('bookOptions.replaceImageFolder') : t('bookOptions.addImageFolder')"
              :data-testid="imageSet ? 'bookOptions.replaceImageFolder' : 'bookOptions.addImageFolder'"
              @change="pickedImages"
            />
          </UiRow>
          <UiRow
            v-if="comic"
            as="button"
            icon="arrow"
            :label="preparing ? t('bookOptions.preparingOffline') : t('bookOptions.prepareOffline')"
            :disabled="preparing"
            data-testid="bookOptions.prepareOffline"
            @click="prepareOffline"
          />
          <UiRow v-if="ebook" as="button" icon="close" :label="t('bookOptions.unlinkEbook')" data-testid="bookOptions.unlinkEbook" @click="askUnlink" />
        </template>
        <UiRow
          v-if="entry"
          as="button"
          icon="close"
          tone="danger"
          :label="t('bookOptions.remove')"
          data-testid="bookOptions.remove"
          @click="ask"
        />
      </UiRowGroup>
      <p v-if="ebooks.supported && entry" class="mt-sm text-footnote text-ink-faint" data-testid="bookOptions.formatHelp">{{ t('bookOptions.formatHelp') }}</p>
      <p v-if="ebooks.supported && entry" class="mt-xxs text-footnote text-ink-faint" data-testid="bookOptions.limitsHelp">{{ t('bookOptions.limitsHelp') }}</p>
      <p v-if="hideError" class="mt-xs text-footnote text-error" role="alert" data-testid="bookOptions.hideError">{{ t(`library.error.${hideError}`) }}</p>
      <p v-if="comic && ebooks.comicPrepareError" class="mt-xs text-footnote text-error" role="alert" data-testid="bookOptions.offlineError">{{ t(comicErrorKey(ebooks.comicPrepareError)) }}</p>
      <p v-if="entry?.hidden" class="mt-xs text-footnote text-ink-faint" data-testid="bookOptions.hideHint">{{ t('bookOptions.hideHint') }}</p>
    </div>
  </UiSheet>

  <SharingBookSheet v-model:open="sharing" :entry="entry" />

  <UiConfirm
    v-model:open="confirming"
    :title="t('removeEntry.title', { title })"
    :text="t('removeEntry.text')"
    :action="history.removeBusy ? t('removeEntry.busy') : t('removeEntry.action')"
    :busy="history.removeBusy"
    :error="history.removeError ? t(`library.error.${history.removeError}`) : null"
    testid="removeEntry"
    @confirm="remove"
  />

  <UiConfirm
    v-model:open="unlinking"
    :title="t('bookEbook.unlink.title')"
    :text="t('bookEbook.unlink.text', { name: ebookName })"
    :action="t('bookEbook.unlink.action')"
    testid="unlinkEbook"
    @confirm="unlink"
  />
</template>
