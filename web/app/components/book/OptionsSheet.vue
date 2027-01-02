<script setup lang="ts">
// The book page's options (D's ⋯ in the top bar; issues #11, #41, #131, #167, #171): Change edition (read-only for a non-Library Book and its only row), plus Share, Hide, Series, ebook actions and Remove from Library for Library Books. Remove is confirmed and says what goes with it (reads and collection places; collections stay); `removed` fires once gone, so the page keeps this mounted with `entry` null.
// Ebook: Add/Replace/Unlink (EPUB linked to this Book after a mismatch question, components/book/Ebook.vue; Unlink confirmed deletes the device copy, the Book stays); a native file input over the row opens the picker, and the sheet closes on pick. Series edits via components/series/EditSheet.vue; Share opens SharingBookSheet with or without her review.
import type { Book, BookSnapshot } from '~/data/books'
import type { LibraryEntry, LibraryErrorCode } from '~/data/library'
import { useEbooksStore } from '~/stores/ebooks'
import { comicFormatKeys, isComicLocalFormat } from '~/data/reader/comicFormat'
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
// Hiding queues offline like Finish/Remove (a later refusal is reported by the sync sheet); an immediate refusal keeps the switch and shows why. One call at a time.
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

async function unlink() {
  if (ebook.value) await ebooks.unlink(ebook.value)
  unlinking.value = false
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="t('bookOptions.title')"
    testid="bookOptions"
  >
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
        <UiRow
          v-if="entry"
          as="button"
          icon="share"
          :label="t('bookOptions.share')"
          data-testid="bookOptions.share"
          @click="share"
        />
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
        <UiRow
          v-if="entry"
          as="button"
          icon="pencil"
          :label="t('series.optionsRow')"
          data-testid="bookOptions.series"
          @click="editSeries"
        />
        <template v-if="ebooks.supported && entry">
          <UiRow
            icon="ebook"
            :label="ebook ? t('bookOptions.replaceEbook') : t('bookOptions.addEbook')"
            class="not-disabled:hover:bg-fill active:bg-fill-strong"
            data-testid="bookOptions.ebookRow"
          >
            <input
              type="file"
              accept=".epub,application/epub+zip,.pdf,application/pdf"
              class="absolute inset-0 size-full cursor-pointer opacity-0"
              :aria-label="ebook ? t('bookOptions.replaceEbook') : t('bookOptions.addEbook')"
              :data-testid="ebook ? 'bookOptions.replaceEbook' : 'bookOptions.addEbook'"
              @change="picked"
            >
          </UiRow>
          <UiRow
            v-if="ebook"
            as="button"
            icon="close"
            :label="t('bookOptions.unlinkEbook')"
            data-testid="bookOptions.unlinkEbook"
            @click="askUnlink"
          />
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
      <p
        v-if="hideError"
        class="mt-xs text-footnote text-error"
        role="alert"
        data-testid="bookOptions.hideError"
      >
        {{ t(`library.error.${hideError}`) }}
      </p>
      <p
        v-if="entry?.hidden"
        class="mt-xs text-footnote text-ink-faint"
        data-testid="bookOptions.hideHint"
      >
        {{ t('bookOptions.hideHint') }}
      </p>
    </div>
  </UiSheet>

  <SharingBookSheet
    v-model:open="sharing"
    :entry="entry"
  />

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
