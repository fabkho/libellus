<script setup lang="ts">
// One Collection (D's collection): its Books in her order under the first cover's light, numbered like a reading list with a grip to drag or arrow-key move. A round + in the top bar opens Book search aimed at this Collection; rename and delete sit behind the more button. A round sort button in the top bar (before +) shows title/author/year/date-added order as a view only (no grips, saved order untouched, remembered on device). Pushed screen in the tab layout.
import { isSavedOrder, sortCollectionEntries } from '~/data/collectionSort'
import { useCollectionsStore } from '~/stores/collections'
import { useSearchStore } from '~/stores/search'
import { provideBookPagerSource } from '~/composables/useBookPagerSource'
import CollectionUndoNote from '~/components/collections/CollectionUndoNote.vue'
import CollectionsCoverSheet from '~/components/collections/CoverSheet.vue'
import { coverPathOf, MOSAIC_SIZE } from '~/data/collections'
import { useCollectionCoverStore } from '~/stores/collectionCover'

definePageMeta({ layout: 'tabs', screen: 'collection', pushed: true })

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const collections = useCollectionsStore()
const search = useSearchStore()
// Renaming, deleting and reordering work offline too: they wait to sync (#93).

const id = computed(() => String(route.params.id))
const page = computed(() => collections.page(id.value))
const collection = computed(() => page.value?.collection ?? null)
const entries = computed(() => collection.value?.entries ?? [])

watch(id, (value) => void collections.loadCollection(value), { immediate: true })

// The Collection's custom cover (when it has one) loads cache-first; the header face and cover
// sheet show the image when loaded, the mosaic while loading/failed/offline uncached.
const coverStore = useCollectionCoverStore()
const coverOpen = ref(false)
const coverPath = computed(() => coverPathOf(collection.value))
const coverUrl = computed(() => coverStore.stateOf(id.value).url)
const mosaicCovers = computed(() => {
  if (entries.value.length) return entries.value.slice(0, MOSAIC_SIZE).map((entry) => entry.book)
  return collections.list.find((summary) => summary.id === id.value)?.covers ?? []
})
watch(
  collection,
  (value) => {
    if (value) void coverStore.load(value.id, coverPathOf(value))
  },
  { immediate: true },
)

// ------------------------------------------------------------------- sort

const sorted = computed(() => !isSavedOrder(collections.sort))
const sortOpen = ref(false)
/**
 * The order a sort shows, as entry ids: taken when the sort is chosen, the page entered, or Books come
 * on or go off it, and held otherwise, so a Book that changes under her eyes (a new edition) never moves
 * the list (docs/MOTION.md: nothing moves while she looks). Her saved order is `entries` itself.
 */
const heldIds = ref<string[]>([])
const idsKey = computed(() => entries.value.map((entry) => entry.id).join())
watch(
  [() => collections.sort, id, idsKey],
  () => {
    heldIds.value = sortedEntries().map((entry) => entry.id)
  },
  { immediate: true },
)
function sortedEntries() {
  return sortCollectionEntries(entries.value, collections.sort, collection.value?.addedAt)
}
const shown = computed(() => {
  if (!sorted.value) return entries.value
  const byId = new Map(entries.value.map((entry) => [entry.id, entry]))
  return heldIds.value.flatMap((entryId) => byId.get(entryId) ?? [])
})
/** The Collection's shown order (saved or sorted) is the Book sheet's pager list. */
provideBookPagerSource(() => shown.value.map((entry) => entry.book.id))
const sortName = computed(() => t(`collection.sort.key.${collections.sort.key}`))

/** The + in the top bar: search, aimed at this Collection. */
function addBooks() {
  if (collection.value) search.open({ collection: { id: collection.value.id, name: collection.value.name } })
}

useHead({ title: () => (collection.value ? `${collection.value.name} · ${t('app.name')}` : t('app.name')) })

function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/collections')
}

// ---------------------------------------------------------------- options

const optionsOpen = ref(false)
const confirmingDelete = ref(false)
const deleting = ref(false)
const deleteError = ref<string | null>(null)
watch(optionsOpen, (open) => {
  if (open) {
    confirmingDelete.value = false
    deleteError.value = null
  }
})

function rename() {
  optionsOpen.value = false
  collections.openRename(id.value)
}

function openCover() {
  optionsOpen.value = false
  coverOpen.value = true
}

async function confirmDelete() {
  if (deleting.value) return
  deleting.value = true
  deleteError.value = null
  const failed = await collections.remove(id.value)
  deleting.value = false
  if (failed) {
    deleteError.value = failed
    return
  }
  await coverStore.forget(id.value)
  optionsOpen.value = false
  // Back to the list it was opened from; a Collection opened from a link puts the list in its place.
  if (window.history.state?.back === '/collections') router.back()
  else await router.replace('/collections')
}
</script>

<template>
  <div class="relative min-h-dvh">
    <UiAmbient :colors="entries[0]?.book.coverColors ?? null" />
    <UiTopBar
      :back-label="t('collection.back')"
      back-testid="collection.back"
      @back="back"
    >
      <template
        v-if="collection && page?.phase !== 'missing'"
        #trailing
      >
        <UiRoundButton
          v-if="entries.length > 1"
          icon="sort"
          :label="t('collection.sortBy', { sort: sortName })"
          :pressed="sorted"
          data-testid="collection.sort"
          @click="sortOpen = true"
        />
        <UiRoundButton
          icon="plus"
          :label="t('collection.add')"
          data-testid="collection.add"
          @click="addBooks"
        />
        <UiRoundButton
          icon="more"
          :label="t('collection.more')"
          data-testid="collection.more"
          @click="optionsOpen = true"
        />
      </template>
    </UiTopBar>

    <template v-if="collection">
      <header class="relative px-screen pt-bar">
        <div class="flex items-start gap-md">
          <CollectionsFace
            v-if="coverPath"
            :covers="mosaicCovers"
            :url="coverUrl"
            class="mt-xs"
            testid="collection.cover"
          />
          <div class="min-w-0 flex-1">
            <h1
              class="book-title text-large-title text-balance wrap-anywhere"
              data-testid="collection.title"
            >
              {{ collection.name }}
            </h1>
            <p
              class="mt-xs text-caption text-ink-muted"
              data-testid="collection.summary"
            >
              {{ t('collection.count', { count: entries.length }, entries.length) }}
              <template v-if="entries.length > 1 && !sorted">
                · {{ t('collection.order') }}
              </template>
            </p>
            <p
              v-if="sorted && entries.length > 1"
              class="mt-xs text-caption text-ink-muted"
              data-testid="collection.sortedHint"
            >
              {{ t('collection.sortedHint') }}
            </p>
          </div>
        </div>
      </header>

      <p
        v-if="collections.reorderError"
        class="relative mx-screen mt-ms text-caption text-error"
        role="alert"
        data-testid="collection.reorderError"
      >
        {{ t('collection.reorderError') }}
      </p>

      <CollectionsEntryList
        v-if="entries.length"
        :collection-id="collection.id"
        :entries="shown"
        :sorted="sorted"
        class="relative px-ms pt-ms"
      />

      <UiEmptyState
        v-else-if="page?.phase === 'ready'"
        screen="collection"
        :title="t('collection.emptyTitle')"
        :text="t('collection.empty')"
        class="relative px-screen pt-lg"
      >
        <UiSearchPrompt
          testid="collection.search"
          :collection="{ id: collection.id, name: collection.name }"
        />
      </UiEmptyState>
    </template>

    <div
      v-else-if="page?.phase === 'missing' || page?.phase === 'error'"
      class="relative px-ml pt-xxl text-center"
      data-testid="collection.missing"
    >
      <p class="book-title text-headline">
        {{ t(page.phase === 'error' ? 'collection.errorTitle' : 'collection.missingTitle') }}
      </p>
      <p class="mt-sm text-subhead text-ink-muted">
        {{ t(page.phase === 'error' ? 'collection.error' : 'collection.missing') }}
      </p>
      <div class="mt-lg flex justify-center">
        <UiButton
          v-if="page.phase === 'error'"
          tone="secondary"
          size="md"
          data-testid="collection.retry"
          @click="collections.loadCollection(id)"
        >
          {{ t('collection.retry') }}
        </UiButton>
        <UiButton
          v-else
          tone="secondary"
          size="md"
          to="/collections"
          data-testid="collection.toCollections"
        >
          {{ t('collection.toCollections') }}
        </UiButton>
      </div>
    </div>

    <UiSheet
      v-model:open="optionsOpen"
      header-mode="fixed"
      header-layout="title"
      :title="collection?.name ?? ''"
      testid="collectionOptions"
    >
      <div class="pt-xs pb-sm">
        <template v-if="!confirmingDelete">
          <UiRowGroup>
            <UiRow
              as="button"
              icon="pencil"
              :label="t('collection.rename')"
              data-testid="collectionOptions.rename"
              @click="rename"
            />
            <UiRow
              as="button"
              icon="stack"
              :label="t('collection.cover')"
              data-testid="collectionOptions.cover"
              @click="openCover"
            />
            <UiRow
              as="button"
              icon="close"
              tone="danger"
              :label="t('collection.delete')"
              data-testid="collectionOptions.delete"
              @click="confirmingDelete = true"
            />
          </UiRowGroup>
        </template>
        <template v-else>
          <p
            class="px-xs text-subhead text-ink"
            data-testid="collectionOptions.confirmText"
          >
            {{ t('collection.deleteConfirm', { name: collection?.name ?? '' }) }}
          </p>
          <p class="mt-xs px-xs text-caption text-ink-muted">
            {{ t('collection.deleteKeeps') }}
          </p>
          <p
            v-if="deleteError"
            class="mt-ms px-xs text-caption text-error"
            role="alert"
            data-testid="collectionOptions.error"
          >
            {{ t(`collections.error.${deleteError}`) }}
          </p>
          <div class="mt-lg">
            <UiButton
              block
              tone="danger"
              :disabled="deleting"
              data-testid="collectionOptions.confirmDelete"
              @click="confirmDelete"
            >
              {{ deleting ? t('collection.deleting') : t('collection.delete') }}
            </UiButton>
          </div>
        </template>
      </div>
    </UiSheet>

    <CollectionsSortSheet
      v-model:open="sortOpen"
      :sort="collections.sort"
      @choose="collections.setSort"
    />
    <CollectionsNameSheet />
    <CollectionsCoverSheet
      v-model:open="coverOpen"
      :collection-id="id"
      :cover-path="coverPath"
      :covers="mosaicCovers"
    />
    <CollectionUndoNote :collection-id="id" />
  </div>
</template>
