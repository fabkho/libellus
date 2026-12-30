<script setup lang="ts">
// A member's Books as Regal's row in a card (#23): the Profile's Your shelf
// (the newest, up to a cap) and a year in review (that year's, from January),
// her own Library built on the device (stores/shelf.ts `document`), the
// owner's published file; `published` always the file (a reading page shows
// the owner's shelf, whoever looks at it), or a document handed in (another
// member's profile: her finished reads, built there). A card like the
// Profile's others (`bare`, in a sheet: none of that, it sits on the sheet); the row fills it edge to edge, scrolls sideways under the
// finger and lets the page scroll on; a Book tapped breaks out to the whole
// screen (ShelfRow); the rows that pass `bookSheet` (Profile's own shelf, a
// friend's profile) open the owner-gated Book detail sheet instead.
//
// The card keeps its size (22rem) whatever is in it, so nothing shifts when
// the row arrives. Regal's row scales the 3D books and camera from the card's
// height (`pxPerMetre` = height / view height), so the taller card is what makes
// the row larger; no transform or crop of its own.
// The row appears with its intro and no loading step of
// ours: the owner's screens have already warmed Regal's chunk, the library file
// and the first Spines (useShelfPreload); anyone's card warms its own when it
// mounts. While nothing is drawn the card is its plain surface: no slabs, no
// spinner. Without Regal's chunk (offline, never fetched) it says so quietly.
//
// A card below the fold waits for the viewport (`gated`, near): only then does it ask for the shelf
// (`stores/shelf.ts` `load`) and mount Regal's row (`LazyShelfRow`, the `regal` chunk), so opening the
// Profile and leaving without scrolling fetches no three.js and builds no document. Regal holds its intro
// until the card is first seen (`intro="visible"`, fabkho/regal#80), so the Books are there the moment she
// scrolls to them and the intro plays where it is seen.
import { useChunkRecovery } from '~/composables/useChunkRecovery'
import { warmShelfRow } from '~/composables/useShelfPreload'
import { describeError, isChunkError } from '~/data/errorLog'
import type { RegalLibraryFile } from '~/data/export/regalLibraryFile'
import type { MemberShelfBookSheet } from '~/data/memberShelf'
import { useShelfStore } from '~/stores/shelf'

const props = defineProps<{
  /** Only this year's Books, the row starting at January. */
  year?: number | null
  /** Only the newest this many Books. */
  limit?: number | null
  /** What the row is, for assistive technology. */
  label: string
  /** No surface, border or shadow: the row sits on what it stands on (inside a sheet). */
  bare?: boolean
  /** The owner's published file, never the signed-in member's own Library (a reading page). */
  published?: boolean
  /**
   * A document built on the device for this row (her profile's finished reads, `data/memberShelf.ts`
   * `memberShelfFromFinished`): the third source, handed over rather than read and never fetched here. Given, it is the
   * row's — a null one draws nothing rather than fall back to the signed-in member's own Library or the published file.
   */
  library?: RegalLibraryFile | null
  /**
   * Explicit opt-in to the owner-gated Book detail sheet from this row (`data/memberShelf.ts`):
   * the Profile's own shelf and a friend's profile only. Absent keeps Regal's old breakout and its
   * default fallback line; YearRow, Tally and the reading page never pass it.
   */
  bookSheet?: MemberShelfBookSheet | null
}>()

const { t } = useI18n()
const shelf = useShelfStore()
/** The document Regal is handed: the one given, else her own Library (`stores/shelf.ts`); `published` is the file, whoever looks. */
const file = computed(() => {
  if (props.published) return null
  return props.library !== undefined ? props.library : shelf.document
})
// A member's row waits for her own document (`stores/shelf.ts`): without one, Regal would read the
// published file in its place. The owner's (and the reading page's) is that file; a document handed
// in (her profile's) is waited for where it is built, and a null one draws nothing.
const rowReady = computed(() => {
  if (props.published) return true
  if (props.library !== undefined) return !!props.library
  return shelf.source === 'published' || !!shelf.document
})

// A card below the fold does not pay for Regal's row until it comes near the viewport: the Profile's
// and a year in review's cards ask for the shelf and mount `LazyShelfRow` (the `regal` chunk, three.js)
// only once the card is within a view height of the screen. The full-screen shelf screen asks eagerly
// (`pages/profile/shelf.vue`); a document handed in or the reading page's published file is not gated.
const gated = computed(() => props.library === undefined && !props.published)
const near = ref(false)
const inView = computed(() => !gated.value || near.value)
const card = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
function comeNear() {
  if (near.value) return
  near.value = true
  observer?.disconnect()
  observer = null
  // The card's own shelf: nothing was asked for while it was below the fold.
  if (gated.value && shelf.available && !shelf.document && !shelf.shelf && !shelf.loading) void shelf.load()
}

// A head start for a visit that came straight here (shared with the shell's warm-up when that has run).
onMounted(() => {
  if (gated.value) {
    if (typeof IntersectionObserver === 'undefined' || !card.value) comeNear()
    else {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) comeNear()
        },
        { rootMargin: '100% 0px' },
      )
      observer.observe(card.value)
    }
  }
  watch(
    () => rowReady.value && inView.value,
    (now, before) => {
      if (now && !before) warmShelfRow(props.year ?? null, file.value)
    },
    { immediate: true },
  )
})
onBeforeUnmount(() => observer?.disconnect())

// Regal's chunk could not be had (offline before it was ever fetched): a quiet word, not a crash.
const noChunk = ref(false)
const { offered: updateOffered, recovering, recover, updateAndRetry } = useChunkRecovery()
onErrorCaptured((error) => {
  if (!isChunkError(describeError(error).message)) return true
  noChunk.value = true
  void recover(error)
  return false
})
</script>

<template>
  <div
    ref="card"
    class="card relative overflow-hidden rounded-lg"
    :class="!bare && 'bg-surface-raised shadow-raised edge-faint'"
  >
    <div
      v-if="noChunk"
      class="flex h-full flex-col items-center justify-center gap-md px-xl text-center"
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
        size="sm"
        :disabled="recovering"
        data-testid="shelf.updateRetry"
        @click="updateAndRetry"
      >
        {{ recovering ? t('common.updating') : t('common.updateAndRetry') }}
      </UiButton>
    </div>
    <LazyShelfRow
      v-else-if="rowReady && inView"
      :year="year"
      :limit="limit"
      :label="label"
      :library="file"
      :book-sheet="bookSheet ?? null"
    />
  </div>
</template>

<style scoped>
.card {
  height: 22rem;
}
</style>
