<script setup lang="ts">
// Your shelf (#23): the member's Library as Regal's 3D Stack, built on device from her Library (stores/shelf.ts document; the owner's is the published file his portfolio shows), each Book's Spine and back in its cover's one colour; in a build without Regal the address 404s.
// A pushed tab screen filling it in the member's own theme (#214), round back button pinned, count beside the title, immersive tab bar stepping away; Regal handles scroll, drag/flick, tap out, tap again for its back, drag to turn; Back puts an out Book away first.
// Loading: no stand-in, plain surface while Regal and three.js come (LazyShelfStage, regal chunk), then Regal's settle-in (not with Reduce Motion); screen reader hears loading; empty shelf lamp; error says why/Try again (offline once back); chunk failure quiet; ?year=2025 that year only.
import { useChunkRecovery } from '~/composables/useChunkRecovery'
import { describeError, isChunkError } from '~/data/errorLog'
import { ownMemberShelfBookSheet, publishedMemberShelfBookSheet } from '~/data/memberShelf'
import { useLibraryStore } from '~/stores/library'
import { useShelfStore } from '~/stores/shelf'

definePageMeta({
  layout: 'tabs',
  screen: 'shelf',
  pushed: true,
  immersive: true,
  // Runs in the app's entry, before this page's chunk loads: the config only (the tab layout is
  // signed in already). A build without Regal (appConfig.regal, regal.config.ts) has no shelf.
  validate: () => useAppConfig().regal === true,
})

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const shelf = useShelfStore()
const library = useLibraryStore()
/** Verified Book addresses for the Stack's own Library; a published file's ids stay unverified and fail closed. */
const shelfBookSheet = computed(() =>
  shelf.source === 'published'
    ? publishedMemberShelfBookSheet()
    : ownMemberShelfBookSheet([...library.reading, ...library.finished]),
)
const { count } = useFigures()

useHead({ title: () => `${t('shelf.title')} · ${t('app.name')}` })

/** `?year=2025`: only the Books finished that year. */
const year = computed(() => {
  const value = Number(route.query.year)
  return Number.isInteger(value) && value >= 1000 && value <= 9999 ? value : null
})
const books = computed(() => (year.value ? shelf.readIn(year.value) : (shelf.shelf?.books ?? [])))
const countText = computed(() =>
  year.value
    ? t('shelf.yearCount', { year: year.value, count: count(books.value.length) }, books.value.length)
    : t('shelf.count', { count: count(books.value.length) }, books.value.length),
)

// The 3D has the Library and is drawing it.
const ready = ref(false)
/** Nothing finished or being read yet: the empty state, not an empty room. */
const empty = computed(() => !!shelf.shelf && books.value.length === 0)
// Regal's chunk could not be had (offline before it was ever fetched): a quiet word instead of the 3D.
const noChunk = ref(false)
const { offered: updateOffered, recovering, recover, updateAndRetry } = useChunkRecovery()
onErrorCaptured((error) => {
  if (!isChunkError(describeError(error).message)) return true
  noChunk.value = true
  void recover(error)
  return false
})
const stage = ref<{ picked: boolean; putAway: () => void } | null>(null)

onMounted(() => {
  void shelf.load()
})

// A Book that is out goes back first, for the round button as for the system Back (a layer
// over the page, like a sheet: useBackDismiss); then back to where the shelf was opened from.
useBackDismiss(
  () => stage.value?.picked ?? false,
  () => stage.value?.putAway(),
)
function back() {
  if (stage.value?.picked) return stage.value.putAway()
  if (canGoBack(window.history.state)) router.back()
  else void navigateTo(year.value ? `/profile/${year.value}` : '/profile')
}
</script>

<template>
  <div
    class="fixed inset-0 mx-auto flex max-w-(--size-max-content) flex-col overflow-hidden bg-surface text-ink"
    data-testid="shelf"
  >
    <UiTopBar
      :title="t('shelf.title')"
      :back-label="t('shelf.back')"
      back-testid="shelf.back"
      @back="back"
    >
      <template #trailing>
        <span
          v-if="shelf.shelf && !empty"
          class="figures pr-xs text-meta text-ink-muted"
          data-testid="shelf.count"
        >{{ countText }}</span>
      </template>
    </UiTopBar>

    <div class="safe-bottom relative min-h-0 flex-1">
      <div class="relative h-full">
        <!-- Regal's Stack starts with the top of the pile in the middle of its view. Its view reaches
             up behind the top bar, so the pile starts above the middle and fills the rest, and a
             Book taken out stands clear of the card about it at the bottom. -->
        <div
          v-if="shelf.shelf && !empty && !noChunk"
          class="lift absolute inset-x-0 bottom-0"
        >
          <LazyShelfStage
            ref="stage"
            :year="year"
            :library="shelf.document"
            :book-sheet="shelfBookSheet"
            :class="ready && 'ready'"
            data-testid="shelf.stage"
            @ready="ready = true"
          />
        </div>

        <div
          v-if="empty"
          class="absolute inset-0 flex flex-col justify-center pb-xxl"
          data-testid="shelf.emptyState"
        >
          <UiEmptyState
            screen="shelf"
            :title="t('shelf.empty.title')"
            :text="t('shelf.empty.text')"
          />
        </div>

        <div
          v-else-if="noChunk"
          class="absolute inset-0 flex flex-col items-center justify-center gap-md px-xl text-center"
        >
          <p
            class="text-subhead text-ink-muted"
            data-testid="shelf.noChunk"
          >
            {{ updateOffered ? t('common.chunkFailed') : t('shelf.noChunk') }}
          </p>
          <UiButton
            v-if="updateOffered"
            tone="secondary"
            size="md"
            :disabled="recovering"
            data-testid="shelf.updateRetry"
            @click="updateAndRetry"
          >
            {{ recovering ? t('common.updating') : t('common.updateAndRetry') }}
          </UiButton>
        </div>

        <span
          v-if="!ready && !empty && !noChunk && !(shelf.loadError && !shelf.shelf)"
          class="sr-only"
          aria-live="polite"
          data-testid="shelf.loading"
        >{{ t('shelf.loading') }}</span>

        <div
          v-if="shelf.loadError && !shelf.shelf"
          class="absolute inset-0 flex flex-col items-center justify-center gap-md px-xl text-center"
          data-testid="shelf.error"
        >
          <p class="text-subhead text-ink-muted">
            {{ shelf.loadError === 'offline' ? t('shelf.offline') : t('shelf.loadError') }}
          </p>
          <UiButton
            v-if="shelf.loadError !== 'offline'"
            tone="secondary"
            size="md"
            :disabled="shelf.loading"
            data-testid="shelf.retry"
            @click="shelf.load()"
          >
            {{ shelf.loading ? t('shelf.loading') : t('shelf.retry') }}
          </UiButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lift {
  top: -20%;
}
</style>
