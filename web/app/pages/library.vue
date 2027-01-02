<script setup lang="ts">
// Library (D's library-want/reading/finished): three left-spaced Status tabs and one quiet icon-only sliders button in the sticky tabs row; beneath it the active filter chips (no border, scroll with the list) and the unified Filter & sort sheet (sort pills + filter facets, remembered per member on device). Want to read newest first; Currently reading compact cards with cover light, since line, progress and Update, newest start first; Finished grouped by finish year with Rating; abandoned latest read dimmed ("Not finished", #10); #14 Collections.
// The tabs row stays pinned under the status bar while every segment scrolls; a fixed veiled strip covers the status-bar inset above it, and Finished's year headings pin beneath it. Empty Library shows lamp over shelf + search way.
// Kept alive: returning restores segment and scroll; lists refresh quietly in background.
import type { EntryStatus, LibraryEntry } from '~/data/library'
import { activeFilters, arrange, isDefaultSort, sortFor } from '~/data/libraryView'
import { SEGMENTS } from '~/utils/bookStatus'
import { useLibraryStore } from '~/stores/library'
import { useGenresStore } from '~/stores/genres'
import { useLibraryViewStore } from '~/stores/libraryView'
import { useSessionStore } from '~/stores/session'
import { useFriendsBooksStore } from '~/stores/friendsBooks'
import { downSwipe, moveSwipe, swipeSegment, upSwipe, type SwipeGesture, type SwipeSample } from '~/utils/librarySwipe'
import { provideBookPagerSource } from '~/composables/useBookPagerSource'
import { useEntryListMotion } from '~/composables/useEntryListMotion'

definePageMeta({ layout: 'tabs', screen: 'library', keepalive: true })

const { t } = useI18n()
const { formatDay, dayOfRead } = useDays()
const library = useLibraryStore()
const libraryView = useLibraryViewStore()
// The genre filter's lookup (#168): provided to the view store by the genres store, which the device fills at once.
const bookGenres = useGenresStore()

// Followed members who want the same Books (circle_want), by her Book's id; asked when the Library shows.
const friendsBooks = useFriendsBooksStore()
const friendsWant = computed(() => friendsBooks.want)

/** The card's own line above its bar: since when this read is going, and which day of it. */
const sinceOf = (entry: LibraryEntry) => {
  const startedOn = entry.latestSession?.startedOn
  return startedOn ? t('book.since', { date: formatDay(startedOn), day: dayOfRead(startedOn) }) : null
}

const segment = ref<EntryStatus>('want_to_read')

/**
 * The lists as the screen shows them: held while a sheet is on screen (a
 * Finish's card stays while the sheet falls away, then collapses) and while
 * the Library is in the background (a Start on the book page arrives when she
 * is back), so the change moves where she sees it (`UiListMotion`).
 */
const lists = useSettled(() => ({
  want_to_read: library.wantToRead,
  reading: library.reading,
  finished: library.finished,
}))

const counts = computed<Record<EntryStatus, number>>(() => ({
  want_to_read: lists.value.want_to_read.length,
  reading: lists.value.reading.length,
  finished: lists.value.finished.length,
}))

/**
 * The segments are tabs (WAI-ARIA's tabs pattern): one stop for Tab, the arrows (and Home, End)
 * move between them and show the one they land on, and the list under them is its tab panel.
 */
const tabIds = useId()
const tabId = (status: EntryStatus) => `${tabIds}-${status}`
const panelId = `${tabIds}-panel`
const tabsEl = useTemplateRef<HTMLElement>('tabs')
function onTabsKeydown(event: KeyboardEvent) {
  const at = SEGMENTS.indexOf(segment.value)
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: SEGMENTS.length - 1 }[event.key]
  if (to === undefined) return
  event.preventDefault()
  const next = SEGMENTS[(to + SEGMENTS.length) % SEGMENTS.length]
  segment.value = next ?? segment.value
  void nextTick(() => tabsEl.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}

// Swipe between segments (touch and pen): left next, right previous, clamped at ends; vertical drag scrolls page; tabs remain single-tap/keyboard alternative.
// Swipe surface is list content below view bar (rows, cards, year headings, empty states), never tabs, view bar, fields, marked elements, modal layers or sideways scrollers.
const surface = useTemplateRef<HTMLElement>('surface')
/** Parts a swipe never starts on: fields, marked controls and dialogs.
 *  (`data-no-swipe` is the app's and the UI base's marker for its own gestures.) */
const OWN_SWIPE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-no-swipe], [role="dialog"], dialog'
let gesture: SwipeGesture | null = null
/** The pointer we captured once the gesture locked horizontal, if any. */
let captured: number | null = null
/** A recognised swipe must not also activate the row, link or button it ended on. */
let swiped = false

const sampleOf = (event: PointerEvent): SwipeSample => ({
  pointerId: event.pointerId,
  x: event.clientX,
  y: event.clientY,
  time: event.timeStamp,
})

/** A box that scrolls sideways keeps its own gesture (its content can also be scrolled with no overflow yet). */
function isHorizontalScroller(el: HTMLElement): boolean {
  const { overflowX } = getComputedStyle(el)
  return (overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1
}

/** Whether a pointer down on the element may begin a swipe. */
function canSwipeFrom(target: Element): boolean {
  const root = surface.value
  if (!root || root.closest('[inert]') || target.closest(OWN_SWIPE)) return false
  for (let el: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement; el && el !== root; el = el.parentElement) {
    if (isHorizontalScroller(el)) return false
  }
  return true
}

function releaseCapture() {
  const id = captured
  captured = null
  if (id !== null && surface.value?.hasPointerCapture(id)) surface.value.releasePointerCapture(id)
}

function cancelSwipe() {
  releaseCapture()
  gesture = null
}

/** A key press on the surface is not the click of a swipe that ended on a row. */
function clearSwipeClick() {
  swiped = false
}
/**
 * A pointer down anywhere: a second pointer cancels the gesture in progress (a pinch or
 * another finger is never hijacked), and only touch/pen primary contacts on the surface that
 * pass the filters start one. Listening on the window means a throwaway pointer off the
 * surface cancels a gesture too.
 */
function onWindowPointerDown(event: PointerEvent) {
  if (gesture) {
    if (event.pointerId !== gesture.pointerId) cancelSwipe()
    return
  }
  swiped = false
  if (event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0) return
  const target = event.target
  if (!(target instanceof Element) || !surface.value?.contains(target) || !canSwipeFrom(target)) return
  gesture = downSwipe(null, sampleOf(event), window.innerWidth)
}

function onSwipeMove(event: PointerEvent) {
  if (!gesture) return
  if (event.pointerId !== gesture.pointerId) {
    cancelSwipe()
    return
  }
  const next = moveSwipe(gesture, sampleOf(event))
  if (!next) {
    cancelSwipe()
    return
  }
  gesture = next
  // Hold the pointer once the gesture is clearly horizontal, so its release lands here even off
  // the surface; taps never capture, so a tap still activates what it was on.
  if (next.axis === 'horizontal' && captured === null) {
    captured = event.pointerId
    try {
      surface.value?.setPointerCapture(event.pointerId)
    } catch {
      // A synthetic pointer, or one already released: the gesture still resolves on its release.
    }
  }
}

function onSwipeUp(event: PointerEvent) {
  const active = gesture
  if (!active) return
  if (event.pointerId !== active.pointerId) {
    cancelSwipe()
    return
  }
  gesture = null
  releaseCapture()
  const direction = upSwipe(active, sampleOf(event), window.innerWidth)
  if (!direction) return
  swiped = true
  const next = swipeSegment(segment.value, direction)
  if (next) segment.value = next
}

function onSwipeCancel(event: PointerEvent) {
  if (!gesture) return
  if (event.type === 'lostpointercapture' && event.pointerId !== captured) return
  cancelSwipe()
}

/** A swipe that switched (or asked to, at the ends) must not also open the row it ended on. */
function swallowSwipe(event: MouseEvent) {
  if (!swiped) return
  swiped = false
  event.stopPropagation()
  event.preventDefault()
}

onMounted(() => {
  window.addEventListener('pointerdown', onWindowPointerDown, true)
  window.addEventListener('pointermove', onSwipeMove, true)
  window.addEventListener('pointerup', onSwipeUp, true)
  window.addEventListener('pointercancel', onSwipeCancel, true)
  window.addEventListener('resize', measureToolbar)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onWindowPointerDown, true)
  window.removeEventListener('pointermove', onSwipeMove, true)
  window.removeEventListener('pointerup', onSwipeUp, true)
  window.removeEventListener('pointercancel', onSwipeCancel, true)
  window.removeEventListener('resize', measureToolbar)
  toolbarObserver?.disconnect()
  cancelSwipe()
})
onDeactivated(() => {
  cancelSwipe()
  swiped = false
})

/**
 * Filters and sort (#169): each list's own, as the screen shows them (held while a sheet is on
 * screen, like the lists, so the change is seen where the member is looking).
 */
const views = useSettled(() => ({ ...libraryView.views }))
const view = computed(() => views.value[segment.value])
const genres = computed(() => libraryView.genres)
/** The unified Filter & sort sheet, opened by the quiet sliders button in the tabs row. */
const filterOpen = ref(false)
const chips = computed(() => activeFilters(segment.value, view.value, { genres: genres.value !== null }))
const sortChanged = computed(() => !isDefaultSort(segment.value, view.value.sort))
const filterLabel = computed(() => (chips.value.length ? t('library.view.filterCount', { count: chips.value.length }) : t('library.view.label')))

/** The sticky tabs row's measured height, so Finished's year headings pin exactly beneath it (no magic offsets). */
const toolbar = useTemplateRef<HTMLElement>('toolbar')
const toolbarH = ref(44)
let toolbarObserver: ResizeObserver | null = null
function measureToolbar() {
  const el = toolbar.value
  if (el) toolbarH.value = el.getBoundingClientRect().height
}
function observeToolbar(el: HTMLElement | null) {
  toolbarObserver?.disconnect()
  toolbarObserver = null
  if (!el) return
  measureToolbar()
  if (typeof ResizeObserver !== 'undefined') {
    toolbarObserver = new ResizeObserver(measureToolbar)
    toolbarObserver.observe(el)
  }
}
watch(toolbar, (el) => observeToolbar(el), { flush: 'post' })
/** The entries of the chosen segment before the filters and the sort. */
const base = computed<readonly LibraryEntry[]>(() => lists.value[segment.value])
const arranged = computed(() => arrange(base.value, segment.value, view.value, { genres: genres.value }))
/** The active segment's shown order is the Book sheet's pager list (filters and sort kept). */
provideBookPagerSource(() => arranged.value.map((entry) => entry.book.id))
/** The list is empty because of the filters, not because there are no books. */
const noMatch = computed(() => base.value.length > 0 && arranged.value.length === 0)

/**
 * What Finished shows, by the year of the end date (the list is newest first already). Another
 * order than by the date read is one list without years.
 */
const years = computed(() => {
  if (!arranged.value.length) return []
  if (sortFor('finished', view.value.sort).key !== 'dateRead') return [{ year: null, entries: [...arranged.value] }]
  const groups: { year: string | null; entries: LibraryEntry[] }[] = []
  for (const entry of arranged.value) {
    const year = entry.latestSession?.endedOn?.slice(0, 4) ?? ''
    const group = groups.at(-1)
    if (group?.year === year) group.entries.push(entry)
    else groups.push({ year, entries: [entry] })
  }
  return groups
})

// Collection-grade row motion for the three lists (docs/MOTION.md, Collection rows): real lists of
// li > .track > .surface, an opening stagger once per list landing, and UiListMotion's room changes.
// A sort, filter, chip, Undo or quiet refresh keeps the same list root, so it never replays the opening.
const wantMotion = useTemplateRef<{ $el: HTMLUListElement }>('wantMotion')
const readingMotion = useTemplateRef<{ $el: HTMLUListElement }>('readingMotion')
const finishedMotion = useTemplateRef<HTMLElement>('finishedMotion')
const wantMotionEl = computed(() => wantMotion.value?.$el)
const readingMotionEl = computed(() => readingMotion.value?.$el)
const finishedMotionEl = computed(() => finishedMotion.value ?? undefined)
const wantOrder = () => (segment.value === 'want_to_read' ? arranged.value.map((entry) => entry.id).join() : '')
const readingOrder = () => (segment.value === 'reading' ? arranged.value.map((entry) => entry.id).join() : '')
const finishedOrder = () =>
  segment.value === 'finished'
    ? years.value.map((group) => `${group.year ?? 'all'}:${group.entries.map((entry) => entry.id).join(',')}`).join('|')
    : ''
const { enterRow: enterWantRow, leaveRow: leaveWantRow, clearRow: clearWantRow } = useEntryListMotion(wantMotionEl, wantOrder, { quietMount: true })
const { enterRow: enterReadingRow, leaveRow: leaveReadingRow, clearRow: clearReadingRow } = useEntryListMotion(
  readingMotionEl,
  readingOrder,
  { quietMount: true },
)
const { enterRow: enterFinishedRow, leaveRow: leaveFinishedRow, clearRow: clearFinishedRow } = useEntryListMotion(
  finishedMotionEl,
  finishedOrder,
  { surfaces: 'ul > li > .track > .surface', quietMount: true },
)
const empty = computed(
  () => library.loaded && !library.wantToRead.length && !library.reading.length && !library.finished.length,
)

onActivated(() => {
  // Not again while the lists are fresh (stores/library.ts, `FRESH_MS`).
  void library.load({ ifStale: true })
  // The store asks by itself when her lists arrive or change; coming back asks again once the answer is stale.
  void friendsBooks.load({ ifStale: true })
  void bookGenres.load({ ifStale: true })
  // Sent here to look at one list (the Profile's genres, #168): that segment, as filtered.
  if (libraryView.focus) {
    segment.value = libraryView.focus
    libraryView.focus = null
  }
})
// Kept alive, so a member change (the list reset) while it is not showing has
// to bring it back by itself.
const session = useSessionStore()
watch(
  () => session.member?.id,
  (member) => {
    if (!member) return
    void library.load()
    void bookGenres.load()
  },
)
</script>

<template>
  <div :style="{ '--library-toolbar-h': `${toolbarH}px` }">
    <CollectionsLibraryLink
      v-if="library.loaded"
      :only-if-any="empty"
      class="mb-md"
    />
    <UiEmptyState
      v-if="empty"
      screen="library"
      :title="t('library.emptyTitle')"
      :text="t('library.empty')"
      class="pt-xl"
    >
      <UiSearchPrompt testid="library.search" />
    </UiEmptyState>

    <div v-else-if="library.loaded">
      <!-- Status-bar cover for the sticky tabs row: masked blur layers over the inset, falling to the room surface,
           always there so every segment scrolling under the clock stays legible. Glass off and reduced transparency
           use the opaque fallback. -->
      <div
        class="toolbar-veil pointer-events-none"
        data-testid="library.toolbarVeil"
        aria-hidden="true"
        inert
      >
        <div class="toolbar-veil__layer toolbar-veil__layer--1" />
        <div class="toolbar-veil__layer toolbar-veil__layer--2" />
        <div class="toolbar-veil__layer toolbar-veil__layer--3" />
        <div class="toolbar-veil__layer toolbar-veil__layer--4" />
        <div class="toolbar-veil__tint" />
        <div class="toolbar-veil__fallback" />
      </div>

      <!-- One sticky row: the Status tabs, left-spaced, and the quiet icon-only Filter & sort button at the right. -->
      <div
        ref="toolbar"
        class="library-toolbar"
        data-testid="library.toolbar"
      >
        <div class="library-tabs flex items-center border-b-(length:--stroke-hairline) border-hairline-strong">
          <div
            ref="tabs"
            role="tablist"
            :aria-label="t('library.segmentsLabel')"
            class="library-tablist flex min-w-0 flex-1 items-center"
          >
            <button
              v-for="status in SEGMENTS"
              :id="tabId(status)"
              :key="status"
              type="button"
              role="tab"
              :aria-selected="segment === status"
              :aria-controls="panelId"
              :tabindex="segment === status ? 0 : -1"
              class="segment relative flex h-(--size-touch) items-center whitespace-nowrap"
              :class="segment === status ? 'on text-ink' : 'text-ink-faint'"
              :data-testid="`library.segment.${status}`"
              @click="segment = status"
              @keydown="onTabsKeydown"
            >
              {{ t(`library.segment.${status}`) }}
              <span
                class="tab-count figures"
                :class="segment === status ? 'text-ink-muted' : 'text-ink-faint'"
              >{{ counts[status] }}</span>
            </button>
          </div>
          <button
            v-if="base.length"
            type="button"
            class="view-button"
            :aria-label="filterLabel"
            :aria-pressed="chips.length > 0 || sortChanged"
            aria-haspopup="dialog"
            data-testid="library.view"
            @click="filterOpen = true"
          >
            <!-- A crisp inline Lucide sliders icon (no filter icon in @fabkho/ui yet); no face, no border. -->
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />
            </svg>
            <span
              v-if="chips.length"
              class="view-count figures"
              data-testid="library.view.filterCount"
              aria-hidden="true"
            >{{ chips.length }}</span>
          </button>
        </div>
      </div>

      <div
        :id="panelId"
        role="tabpanel"
        :aria-labelledby="tabId(segment)"
      >
        <!-- Active filters of the chosen list (#169): under the sticky tabs row, outside it, with no border; their sheet lives with them. -->
        <LibraryViewBar
          v-if="base.length"
          v-model:filter-open="filterOpen"
          :status="segment"
          :view="view"
          :entries="base"
          :genres="genres"
        />

        <!-- The swipe surface: everything under the tabs row and active chips, never the tabs, the view button, fields or a sheet. -->
        <div
          ref="surface"
          class="swipe-surface"
          data-testid="library.swipeSurface"
          @lostpointercapture="onSwipeCancel"
          @click.capture="swallowSwipe"
          @keydown.capture="clearSwipeClick"
        >
          <UiListMotion
            v-if="segment === 'want_to_read' && lists.want_to_read.length"
            ref="wantMotion"
            tag="ul"
            still
            class="library-rows flex flex-col pt-xs"
            data-testid="library.wantToRead"
            @enter="enterWantRow"
            @after-enter="clearWantRow"
            @enter-cancelled="clearWantRow"
            @leave="leaveWantRow"
            @after-leave="clearWantRow"
            @leave-cancelled="clearWantRow"
          >
            <li
              v-for="(entry, index) in arranged"
              :key="entry.id"
              class="entry-row"
              :data-entry="entry.id"
            >
              <div class="track">
                <LibraryEntryRow
                  class="surface entry-surface entry-surface--fill rounded-md"
                  :entry="entry"
                  :eager="index < 8"
                  :friends="friendsWant[entry.book.id]"
                />
              </div>
            </li>
          </UiListMotion>

          <UiListMotion
            v-else-if="segment === 'reading' && lists.reading.length"
            ref="readingMotion"
            tag="ul"
            still
            class="library-cards flex flex-col gap-ms pt-md"
            data-testid="library.reading"
            @enter="enterReadingRow"
            @after-enter="clearReadingRow"
            @enter-cancelled="clearReadingRow"
            @leave="leaveReadingRow"
            @after-leave="clearReadingRow"
            @leave-cancelled="clearReadingRow"
          >
            <li
              v-for="(entry, index) in arranged"
              :key="entry.id"
              class="entry-row"
              :data-entry="entry.id"
            >
              <div class="track">
                <!-- The same card Home's Currently reading shows (the owner's decision, state L of docs/proposals/home-card-mocks-2026-11-15.md):
                 its `since` line takes the slot the pace line held, compact matches Home's card height, and the cover keeps the Library's `md` width. -->
                <ReadingCard
                  class="surface entry-surface"
                  :entry="entry"
                  :eager="index < 4"
                  scope="library"
                  cover="md"
                  compact
                  :since="sinceOf(entry)"
                />
              </div>
            </li>
          </UiListMotion>

          <div
            v-else-if="segment === 'finished' && lists.finished.length"
            ref="finishedMotion"
            class="flex flex-col"
            data-testid="library.finished"
          >
            <section
              v-for="(group, g) in years"
              :key="group.year ?? 'all'"
              class="flex flex-col"
              data-testid="library.year"
            >
              <!-- Pinned while its year scrolls by, as iOS lists pin their section headers. -->
              <!-- Named as one phrase: the year and its count side by side read as one number ("202615"). -->
              <h2
                v-if="group.year !== null"
                class="year sticky z-10 -mx-screen flex items-center justify-between bg-surface px-screen pt-md pb-xs"
                :aria-label="t('library.yearHeading', { year: group.year || t('library.undated'), count: group.entries.length }, group.entries.length)"
              >
                <span
                  class="eyebrow"
                  data-testid="library.yearTitle"
                >{{ group.year || t('library.undated') }}</span>
                <span class="eyebrow text-ink-faint">{{ group.entries.length }}</span>
              </h2>
              <UiListMotion
                tag="ul"
                still
                class="library-rows flex flex-col"
                @enter="enterFinishedRow"
                @after-enter="clearFinishedRow"
                @enter-cancelled="clearFinishedRow"
                @leave="leaveFinishedRow"
                @after-leave="clearFinishedRow"
                @leave-cancelled="clearFinishedRow"
              >
                <li
                  v-for="(entry, index) in group.entries"
                  :key="entry.id"
                  class="entry-row"
                  :data-entry="entry.id"
                >
                  <div class="track">
                    <LibraryEntryRow
                      class="surface entry-surface entry-surface--fill rounded-md"
                      :entry="entry"
                      :eager="g === 0 && index < 8"
                    />
                  </div>
                </li>
              </UiListMotion>
            </section>
          </div>
          <div
            v-else
            class="px-lg pt-xxl text-center"
            :data-testid="`library.segmentEmpty.${segment}`"
          >
            <p class="book-title text-callout">
              {{ t(`library.segmentEmpty.${segment}.title`) }}
            </p>
            <p class="mt-xs text-subhead text-ink-muted">
              {{ t(`library.segmentEmpty.${segment}.text`) }}
            </p>
          </div>

          <!-- The filters leave nothing: not an empty list, a way out. -->
          <div
            v-if="noMatch"
            class="px-lg pt-xxl text-center"
            data-testid="library.viewEmpty"
          >
            <p class="book-title text-callout">
              {{ t('library.view.empty.title') }}
            </p>
            <p class="mt-xs text-subhead text-ink-muted">
              {{ t('library.view.empty.text') }}
            </p>
            <UiButton
              tone="secondary"
              size="md"
              class="mt-md"
              data-testid="library.viewEmpty.clear"
              @click="libraryView.clear(segment)"
            >
              {{ t('library.view.empty.clear') }}
            </UiButton>
          </div>
        </div>
      </div>
    </div>

    <div
      v-else-if="library.loadError"
      class="px-lg pt-xxl text-center"
      data-testid="library.loadError"
    >
      <p class="text-subhead text-ink-muted">
        {{ t('library.loadError') }}
      </p>
      <UiButton
        tone="secondary"
        size="md"
        class="mt-md"
        data-testid="library.retry"
        @click="library.load()"
      >
        {{ t('library.retry') }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
/* A pinned year sits under the sticky tabs row, not behind it; the height is measured into the CSS
   variable so no offset drifts, and the safe-area top is read through the shell token. */
.year {
  top: calc(var(--safe-area-top) + var(--library-toolbar-h, var(--size-touch)));
}

/* The edge-to-edge strip above the sticky tabs row: the Book sheet's masked top-edge blur
   (components/book/DetailSheet.vue) in a short band, tinted toward the surface and falling to
   solid surface before the tabs, so rows scrolling under the clock never show raw and there is
   no seam with the pinned row. Glass off and reduced transparency use the opaque surface. */
.toolbar-veil {
  position: fixed;
  inset: 0 0 auto;
  z-index: 30;
  height: var(--safe-area-top);
  max-width: var(--size-max-content);
  margin-inline: auto;
  pointer-events: none;
}
.toolbar-veil__layer,
.toolbar-veil__tint,
.toolbar-veil__fallback {
  position: absolute;
  inset: 0;
}
.toolbar-veil__layer--1 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.045 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.045 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 78%, transparent 100%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 78%, transparent 100%);
}
.toolbar-veil__layer--2 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.13 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.13 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 55%, transparent 82%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 55%, transparent 82%);
}
.toolbar-veil__layer--3 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.34 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.34 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 30%, transparent 58%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 30%, transparent 58%);
}
.toolbar-veil__layer--4 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.9 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.9 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, transparent 32%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, transparent 32%);
}
.toolbar-veil__tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--color-surface) 72%, transparent) 0%,
    var(--color-surface) 60%
  );
}
html[data-glass='medium'] .toolbar-veil__tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--color-surface) 86%, transparent) 0%,
    var(--color-surface) 55%
  );
}
.toolbar-veil__fallback {
  display: none;
  background: var(--color-surface);
}
html[data-glass='off'] .toolbar-veil__layer,
html[data-glass='off'] .toolbar-veil__tint {
  display: none;
}
html[data-glass='off'] .toolbar-veil__fallback {
  display: block;
}
@media (prefers-reduced-transparency: reduce) {
  .toolbar-veil__layer,
  .toolbar-veil__tint {
    display: none;
  }
  .toolbar-veil__fallback {
    display: block;
  }
}

/* One sticky row: the Status tabs stay left-spaced with natural gaps, and the single quiet sliders
   button sits at the trailing edge with no face, background or border. The row fills the screen
   width behind the status bar; the hairline belongs to the tabs row, not to the chips below it. */
.library-toolbar {
  position: sticky;
  top: var(--safe-area-top);
  z-index: 20;
  margin-inline: calc(-1 * var(--spacing-screen));
  padding-inline: var(--spacing-screen);
  background: var(--color-surface);
}
.library-tablist {
  justify-content: flex-start;
  column-gap: var(--spacing-lg);
}
.segment {
  gap: var(--spacing-xs);
  padding-inline: 0;
  font-size: var(--text-caption);
  line-height: var(--text-caption--line-height);
  font-weight: var(--font-weight-medium);
  letter-spacing: 0;
}
.tab-count {
  flex: none;
  font-size: var(--text-meta);
  line-height: 1;
}
/* The one quiet view button: a 20 px Lucide sliders glyph in a 44 px target, no background or border;
   the visible filter count rides its upper-right corner. Its layout box ends 12 px into the screen
   margin so the glyph lines up with the content edge while the target keeps its full width. */
.view-button {
  position: relative;
  display: inline-flex;
  width: var(--size-touch);
  height: var(--size-touch);
  flex: none;
  align-items: center;
  justify-content: center;
  margin-right: calc(-1 * var(--spacing-ms));
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-ink-faint);
  transition: color var(--duration-quick) var(--ease-standard);
}
.view-button[aria-pressed='true'] {
  color: var(--color-ink);
}
.view-button > svg {
  flex: none;
}
.view-count {
  position: absolute;
  top: var(--spacing-xs);
  right: var(--spacing-xs);
  font-size: var(--text-eyebrow);
  line-height: 1;
  color: var(--color-accent-ink);
  pointer-events: none;
}

@media (max-width: 380px) {
  .library-tablist {
    column-gap: var(--spacing-md);
  }
  /* Slightly wider touch clearance at 341–380 px where Chromium's German metrics reach the target's edge. */
  .view-button {
    margin-right: calc(-1 * var(--spacing-ms) - var(--spacing-xxs));
  }
}
@media (max-width: 340px) {
  .library-tablist {
    column-gap: var(--spacing-xs);
  }
  .segment {
    gap: var(--spacing-xxs);
    font-size: var(--text-footnote);
  }
  /* The target keeps its 44 px width but its layout box ends 16 px into the screen margin; the glyph
     still sits flush with the content edge, leaving the 320 px German tab row its last few pixels. */
  .view-button {
    margin-right: calc(-1 * var(--spacing-md));
    justify-content: flex-start;
    padding-left: var(--spacing-sm);
  }
}

/* The hairline between Library rows stays on the surface's ::before, so a row opening or
   closing its room moves it with the row instead of shifting the next row's box. */
.library-rows > .entry-row + .entry-row .surface::before {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: var(--stroke-hairline);
  content: '';
  background: var(--color-hairline);
  pointer-events: none;
}

/* The list answers a horizontal swipe between the Status tabs; vertical scroll and pinch stay the browser's. */
.swipe-surface {
  touch-action: pan-y pinch-zoom;
}

/* The lit segment: a lamp hairline under it, with a little of its glow. */
.segment.on::after {
  position: absolute;
  right: 0;
  bottom: calc(-1 * var(--stroke-hairline));
  left: 0;
  height: var(--stroke-focus);
  content: '';
  background: var(--color-accent);
  box-shadow: 0 0 var(--spacing-sm) var(--color-accent-soft);
}
</style>
