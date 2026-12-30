<script setup lang="ts">
// The instance owner edits one shared Catalogue Book by ISBN. The route is a
// 404 for everybody else (the same guard as Waitlist), and the database refuses
// them too. Look up fills the form; Save sends only changes. A new cover is shown
// immediately and its thumbhash/colours are read in the browser when the host
// allows it, as resolveOwn does for a member's own edition. Blank optional facts
// stay unchanged. Success shows the row the database returned, for every member.
import type { BookSnapshot } from '~/data/books'
import type { ResolvedCover } from '~/data/covers'
import {
  buildOwnerBookPayload,
  hasOwnerBookErrors,
  normalizeOwnerIsbn,
  ownerBookDraft,
  validateOwnerBookDraft,
  validateOwnerBookPayload,
  type OwnerBook,
  type OwnerBookErrorCode,
  type OwnerBookFieldErrors,
} from '~/data/ownerBook'
import { isShelfOwner } from '~/utils/shelfOwner'
import { useSessionStore } from '~/stores/session'
import { useOwnerBookStore } from '~/stores/ownerBook'

definePageMeta({
  layout: 'tabs',
  screen: 'bookEdit',
  pushed: true,
  // Runs in the entry, before this page's chunk loads: the session and config only.
  validate: () => isShelfOwner(useSessionStore().member?.id, useRuntimeConfig().public.shelfOwnerId),
})

const { t } = useI18n()
const router = useRouter()
const store = useOwnerBookStore()
const online = useOnline()
// Direct, as this owner preview is not the Library row: arbitrary owner-approved hosts stay direct.
const coverHosts = { ...useCoverHosts(), proxy: false }
const book = computed(() => store.book)
const fieldsBusy = computed(() => store.lookingUp || store.saving)

useHead({ title: () => `${t('ownerBook.title')} · ${t('app.name')}` })

function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/profile/settings')
}

const emptyDraft = () => ({ coverUrl: '', title: '', year: '', pageCount: '', publisher: '', language: '' })
const isbn = ref('')
const draft = reactive(emptyDraft())
const isbnInvalid = ref(false)
const fieldErrors = ref<OwnerBookFieldErrors>({})
const error = ref<OwnerBookErrorCode | null>(null)
const errorAction = ref<'lookup' | 'save' | null>(null)
const saved = ref(false)
const preview = ref<ResolvedCover | null>(null)
const coverBusy = ref(false)
let coverTimer: ReturnType<typeof setTimeout> | undefined
let coverSequence = 0

function existingCover(book: OwnerBook): ResolvedCover {
  return { coverUrl: book.coverUrl, coverThumbhash: book.coverThumbhash, coverColors: book.coverColors }
}

function clearForm() {
  coverSequence++
  clearTimeout(coverTimer)
  coverBusy.value = false
  Object.assign(draft, emptyDraft())
  preview.value = null
  fieldErrors.value = {}
  saved.value = false
}

function prefill(book: OwnerBook) {
  coverSequence++
  clearTimeout(coverTimer)
  coverBusy.value = false
  Object.assign(draft, ownerBookDraft(book))
  preview.value = existingCover(book)
  fieldErrors.value = {}
}

async function lookup() {
  if (store.lookingUp || store.saving) return
  error.value = null
  errorAction.value = null
  isbnInvalid.value = false
  const normalized = normalizeOwnerIsbn(isbn.value)
  if (!normalized) {
    // Keep the previous Book and its draft intact beside the validation message.
    isbnInvalid.value = true
    return
  }
  clearForm()
  const result = await store.lookup(normalized)
  if (result.error) {
    error.value = result.error
    errorAction.value = 'lookup'
    return
  }
  isbn.value = normalized
  prefill(result.data)
}

function candidate(book: OwnerBook, url: string): BookSnapshot {
  return {
    title: draft.title.trim() || book.title,
    authors: [...book.authors],
    isbn13: book.isbn13,
    isbn10: book.isbn10,
    pageCount: book.pageCount,
    year: book.year,
    language: book.language,
    publisher: book.publisher,
    description: null,
    coverUrl: url,
    coverThumbhash: null,
    coverColors: null,
    source: 'import',
    appleId: null,
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

watch(() => draft.coverUrl, (value) => {
  coverSequence++
  const sequence = coverSequence
  clearTimeout(coverTimer)
  const url = value.trim()
  const current = book.value
  if (!current || !url) {
    preview.value = null
    coverBusy.value = false
    return
  }
  if (url === current.coverUrl) {
    preview.value = existingCover(current)
    coverBusy.value = false
    return
  }
  // The picture previews at once; only its derived metadata waits for the probe.
  preview.value = { coverUrl: url, coverThumbhash: null, coverColors: null }
  coverBusy.value = true
  coverTimer = setTimeout(async () => {
    const resolved = await useBookCovers().resolveOwn(candidate(current, url))
    if (sequence !== coverSequence) return
    preview.value = { ...resolved, coverUrl: url }
    coverBusy.value = false
  }, 350)
})

watch(draft, () => (saved.value = false))
onUnmounted(() => {
  coverSequence++
  clearTimeout(coverTimer)
})

async function save() {
  const current = book.value
  if (!current || store.saving || store.lookingUp || coverBusy.value) return
  error.value = null
  errorAction.value = null
  saved.value = false
  fieldErrors.value = validateOwnerBookDraft(draft)
  if (hasOwnerBookErrors(fieldErrors.value)) return
  const payload = buildOwnerBookPayload(current, draft, preview.value?.coverUrl === draft.coverUrl.trim() ? preview.value : null)
  const payloadErrors = validateOwnerBookPayload(payload)
  if (hasOwnerBookErrors(payloadErrors)) {
    fieldErrors.value = { ...fieldErrors.value, ...payloadErrors }
    return
  }
  const result = await store.save(current.id, payload)
  if (result.error) {
    error.value = result.error
    errorAction.value = 'save'
    return
  }
  prefill(result.data)
  // Let the draft watcher observe the programmatic prefill before confirming it.
  await nextTick()
  saved.value = true
}

const errorMessage = computed(() => {
  if (!error.value) return ''
  if (error.value === 'offline') return t('common.offline')
  if (error.value === 'not_owner') return t('ownerBook.error.not_owner')
  if (error.value === 'book_not_found') return t('ownerBook.error.book_not_found')
  return t(errorAction.value === 'save' ? 'ownerBook.error.save' : 'ownerBook.error.lookup')
})

const fieldError = (field: keyof OwnerBookFieldErrors) => fieldErrors.value[field] ? t(`ownerBook.validation.${field}`) : null
const isbnText = computed(() => book.value?.isbn13 ?? book.value?.isbn10 ?? '')
</script>

<template>
  <div class="relative min-h-dvh pb-xl">
    <UiTopBar
      :back-label="t('ownerBook.back')"
      back-testid="ownerBook.back"
      @back="back"
    />

    <header class="px-screen pt-bar">
      <h1
        class="text-large-title"
        data-testid="ownerBook.heading"
      >
        {{ t('ownerBook.title') }}
      </h1>
      <p class="mt-xs text-subhead text-ink-muted">
        {{ t('ownerBook.intro') }}
      </p>
    </header>

    <div class="flex flex-col gap-lg px-screen pt-lg">
      <form
        class="flex flex-col gap-md"
        :aria-busy="store.lookingUp"
        data-testid="ownerBook.lookupForm"
        @submit.prevent="lookup"
      >
        <UiField
          id="owner-book-isbn"
          v-model="isbn"
          :disabled="fieldsBusy"
          :label="t('ownerBook.isbnLabel')"
          :error="isbnInvalid ? t('ownerBook.isbnInvalid') : null"
          error-testid="ownerBook.isbnError"
          :placeholder="t('ownerBook.isbnPlaceholder')"
          inputmode="text"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          enterkeyhint="go"
          data-testid="ownerBook.isbn"
        />
        <UiButton
          type="submit"
          block
          :disabled="store.lookingUp || store.saving"
          :offline="!online"
          data-testid="ownerBook.lookup"
        >
          {{ store.lookingUp ? t('ownerBook.lookingUp') : t('ownerBook.lookup') }}
        </UiButton>
      </form>

      <p
        v-if="errorMessage"
        class="text-footnote text-error"
        role="alert"
        data-testid="ownerBook.error"
      >
        {{ errorMessage }}
      </p>

      <template v-if="book">
        <section
          class="flex items-start gap-md"
          aria-labelledby="owner-book-title"
          data-testid="ownerBook.book"
        >
          <UiCover
            decorative
            :title="draft.title || book.title"
            :authors="book.authors"
            v-bind="coverImage(preview, 'lg', coverHosts)"
            :identity="preview?.coverUrl ?? book.id"
            :thumbhash="preview?.coverThumbhash ?? null"
            :colors="preview?.coverColors ?? null"
            size="lg"
            eager
            data-testid="ownerBook.cover"
          />
          <div class="flex min-w-0 flex-1 flex-col gap-xs pt-xs">
            <h2
              id="owner-book-title"
              class="book-title text-headline wrap-anywhere"
              data-testid="ownerBook.title"
            >
              {{ book.title }}
            </h2>
            <p
              class="text-body text-ink-muted"
              data-testid="ownerBook.authors"
            >
              {{ formatAuthors(book.authors, t('common.etAl')) }}
            </p>
            <p
              class="figures text-meta text-ink-faint"
              data-testid="ownerBook.isbnValue"
            >
              {{ isbnText }}
            </p>
          </div>
        </section>

        <p
          v-if="coverBusy"
          class="text-footnote text-ink-muted"
          role="status"
          data-testid="ownerBook.coverStatus"
        >
          {{ t('ownerBook.coverResolving') }}
        </p>

        <section
          v-if="saved"
          class="rounded-md bg-fill p-md"
          role="status"
          data-testid="ownerBook.saved"
        >
          <p class="text-body text-ink">
            {{ t('ownerBook.saved') }}
          </p>
          <p
            class="book-title mt-xs text-body-large wrap-anywhere"
            data-testid="ownerBook.savedTitle"
          >
            {{ book.title }}
          </p>
          <p class="mt-xxs text-caption text-ink-muted">
            {{ formatAuthors(book.authors, t('common.etAl')) }}
          </p>
        </section>

        <form
          class="flex flex-col gap-md"
          novalidate
          :aria-busy="store.saving"
          data-testid="ownerBook.editForm"
          @submit.prevent="save"
        >
          <UiField
            id="owner-book-cover"
            v-model="draft.coverUrl"
            :disabled="fieldsBusy"
            :label="t('ownerBook.coverUrl')"
            :error="fieldError('coverUrl')"
            error-testid="ownerBook.coverUrlError"
            :hint="t('ownerBook.coverHint')"
            type="url"
            inputmode="url"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            data-testid="ownerBook.coverUrl"
          />
          <UiField
            id="owner-book-title-input"
            v-model="draft.title"
            :disabled="fieldsBusy"
            :label="t('ownerBook.titleLabel')"
            :error="fieldError('title')"
            error-testid="ownerBook.titleError"
            autocomplete="off"
            data-testid="ownerBook.titleInput"
          />
          <div class="grid grid-cols-2 gap-md">
            <UiField
              id="owner-book-year"
              v-model="draft.year"
              :disabled="fieldsBusy"
              :label="t('ownerBook.year')"
              :error="fieldError('year')"
              error-testid="ownerBook.yearError"
              inputmode="numeric"
              autocomplete="off"
              data-testid="ownerBook.year"
            />
            <UiField
              id="owner-book-pages"
              v-model="draft.pageCount"
              :disabled="fieldsBusy"
              :label="t('ownerBook.pageCount')"
              :error="fieldError('pageCount')"
              error-testid="ownerBook.pageCountError"
              inputmode="numeric"
              autocomplete="off"
              data-testid="ownerBook.pageCount"
            />
          </div>
          <UiField
            id="owner-book-publisher"
            v-model="draft.publisher"
            :disabled="fieldsBusy"
            :label="t('ownerBook.publisher')"
            :error="fieldError('publisher')"
            error-testid="ownerBook.publisherError"
            autocomplete="off"
            data-testid="ownerBook.publisher"
          />
          <UiField
            id="owner-book-language"
            v-model="draft.language"
            :disabled="fieldsBusy"
            :label="t('ownerBook.language')"
            :error="fieldError('language')"
            error-testid="ownerBook.languageError"
            :hint="t('ownerBook.languageHint')"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            data-testid="ownerBook.language"
          />

          <p
            v-if="hasOwnerBookErrors(fieldErrors)"
            class="text-footnote text-error"
            role="alert"
            data-testid="ownerBook.validation"
          >
            {{ t('ownerBook.validation.summary') }}
          </p>
          <p class="text-footnote text-ink-faint">
            {{ t('ownerBook.optionalHint') }}
          </p>
          <UiButton
            type="submit"
            block
            :disabled="store.saving || store.lookingUp || coverBusy"
            :offline="!online"
            data-testid="ownerBook.save"
          >
            {{ store.saving ? t('ownerBook.saving') : t('ownerBook.save') }}
          </UiButton>
        </form>
      </template>
    </div>
  </div>
</template>
