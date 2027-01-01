<script setup lang="ts">
// Collections (D's collections) from the Library tab: each Collection as a small lit mosaic of its first
// covers, name and Book count, last edited first; "New collection" at the end and top bar. A pushed screen
// in the tab layout, so the Library stays alive under it.
import { coverPathOf } from '~/data/collections'
import { useCollectionsStore } from '~/stores/collections'
import { useCollectionCoverStore } from '~/stores/collectionCover'

definePageMeta({ layout: 'tabs', screen: 'collections', pushed: true })

const { t } = useI18n()
const router = useRouter()
const collections = useCollectionsStore()
// Making a Collection writes: offline both ways to it say so instead (#15).
const online = useOnline()

useHead({ title: () => `${t('collections.title')} · ${t('app.name')}` })

onMounted(() => void collections.loadList())

// Last edited first. The order is taken when the page is entered and then holds still (a Collection
// edited on the way out of a sheet or on another screen moves when she is back, or, a new one, in
// view of her once the sheet has gone: `useEditedOrder`, docs/MOTION.md, "A list changes").
const ordered = useEditedOrder(() => collections.list, { arrival: 'first', settle: true })

// A Collection's custom cover (when it has one) loads cache-first; while it is loading, failed or
// offline uncached, its face stays the mosaic (the face never changes size).
const coverStore = useCollectionCoverStore()
watch(
  () => collections.list,
  (list) => {
    for (const summary of list) void coverStore.load(summary.id, coverPathOf(summary))
  },
  { immediate: true },
)

// Collections belong to the Library tab: back always leads there, by history when it came from it.
function back() {
  if (canGoBack(window.history.state)) router.back()
  else void navigateTo('/library')
}
</script>

<template>
  <div class="relative min-h-dvh">
    <UiTopBar
      :back-label="t('collections.back')"
      back-testid="collections.back"
      @back="back"
    >
      <template #trailing>
        <UiRoundButton
          :icon="online ? 'plus' : 'offline'"
          :label="online ? t('collections.new') : t('common.offline')"
          :disabled="!online"
          class="disabled:opacity-50"
          data-testid="collections.newTop"
          @click="collections.openCreate()"
        />
      </template>
    </UiTopBar>

    <header class="px-screen pt-bar">
      <h1
        class="text-large-title"
        data-testid="collections.title"
      >
        {{ t('collections.title') }}
      </h1>
      <p class="mt-xs text-subhead text-ink-muted">
        {{ t('collections.intro') }}
      </p>
    </header>

    <UiListMotion
      v-if="collections.loaded && ordered.length"
      class="px-screen pt-ms"
      data-testid="collections.list"
    >
      <NuxtLink
        v-for="(collection, index) in ordered"
        :key="collection.id"
        :to="`/collections/${collection.id}`"
        class="item flex items-center gap-ml py-ms active:opacity-70"
        data-testid="collections.item"
      >
        <CollectionsFace
          :covers="collection.covers"
          :url="coverStore.urlOf(collection.id)"
          :eager="index < 4"
          testid="collections.itemCover"
        />
        <span class="flex min-w-0 flex-1 flex-col gap-xs">
          <span
            class="book-title truncate text-callout"
            data-testid="collections.itemName"
          >{{ collection.name }}</span>
          <span
            class="text-caption text-ink-muted"
            data-testid="collections.itemCount"
          >{{
            t('collections.count', { count: collection.count }, collection.count)
          }}</span>
        </span>
        <UiIcon
          name="chevron"
          :size="16"
          class="text-ink-ghost"
        />
      </NuxtLink>

      <button
        key="new"
        type="button"
        class="item flex w-full items-center gap-ml py-ms text-left text-ink-muted disabled:opacity-50"
        :disabled="!online"
        data-testid="collections.new"
        @click="collections.openCreate()"
      >
        <span class="new flex shrink-0 items-center justify-center rounded-md text-ink-faint"><UiIcon
          :name="online ? 'plus' : 'offline'"
          :size="22"
        /></span>
        <span class="text-body">{{ online ? t('collections.new') : t('common.offline') }}</span>
      </button>
    </UiListMotion>

    <UiEmptyState
      v-else-if="collections.loaded"
      screen="collections"
      :title="t('collections.emptyTitle')"
      :text="t('collections.empty')"
      class="px-screen pt-lg"
    >
      <UiButton
        block
        :offline="!online"
        data-testid="collections.new"
        @click="collections.openCreate()"
      >
        <UiIcon
          name="plus"
          :size="18"
          bold
        />{{ t('collections.new') }}
      </UiButton>
    </UiEmptyState>

    <div
      v-else-if="collections.loadError"
      class="px-lg pt-xxl text-center"
      data-testid="collections.loadError"
    >
      <p class="text-subhead text-ink-muted">
        {{ t('collections.loadError') }}
      </p>
      <UiButton
        tone="secondary"
        size="md"
        class="mt-md"
        data-testid="collections.retry"
        @click="collections.loadList()"
      >
        {{ t('collections.retry') }}
      </UiButton>
    </div>

    <CollectionsNameSheet />
  </div>
</template>

<style scoped>
.item + .item {
  border-top: var(--stroke-hairline) solid var(--color-hairline);
}

/* The size of a mosaic, dashed: a shelf still to be made. */
.new {
  width: calc(2 * var(--size-cover-sm) + 3 * var(--spacing-xs));
  height: calc(3 * var(--size-cover-sm) + 3 * var(--spacing-xs));
  border: var(--stroke-rule) dashed var(--color-hairline-strong);
}
</style>
