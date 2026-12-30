<script setup lang="ts">
// Your shelf (#23): the member's Library as Regal's 3D Stack. Everyone's own,
// built on the device from her Library (stores/shelf.ts `document`, handed to
// Regal as a document: nothing fetched, nothing published), each Book's Spine
// and back in its cover's one colour; the owner's is the published library
// file his portfolio shows. In a build without Regal the address is a page
// that doesn't exist (`validate`, the same 404 as any unknown address).
//
// A pushed screen in the tab layout that fills it, in the member's own theme
// (#214: it used to force the night room; the night room is now what a member
// in the dark theme gets), the round back button pinned, the count beside the
// title, and the Stack filling what is left; the tab bar steps away
// (`immersive`). Regal does the rest: scroll,
// drag or flick through the pile, tap a Book to take it out, tap again for its
// back, drag to turn it. Back (the round button or the system's) puts a Book
// that is out away first.
//
// Loading: no stand-in, as the row's cards. The room is its plain surface
// while Regal and three.js come (`LazyShelfStage`, the `regal` chunk); then
// Regal's own entrance plays, the Stack's settle-in (the Books drop into
// place from the bottom up, as when the pile is re-sorted; none with Reduce
// Motion). A screen reader hears that it is loading. Nothing finished yet: the lamp over the empty shelf, no empty room. The
// Library (or the file) can't be read: why, and Try again (offline: when the
// connection is back). Regal's chunk can't be had (offline before it was ever
// fetched): a quiet word, no crash; once fetched it is kept for offline.
// `?year=2025` (a year in review's stack, opened full screen): that year only.
import { useChunkRecovery } from '~/composables/useChunkRecovery'
import { describeError, isChunkError } from '~/data/errorLog'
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
