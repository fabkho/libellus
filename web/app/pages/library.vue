<script setup lang="ts">
// Library (D's library-want/reading/finished): three Status segments with counts, then chosen entries. Want to read newest first; Currently reading cards with cover light, since when, Finish, newest start first; Finished grouped by finish year with Rating; abandoned latest read dimmed ("Not finished", #10); #14 Collections.
// In the tabs row: icon-only round Filter and Sort buttons (pressed when set / not the list's order), with the active filter chips + Clear under them; filters and sort (#169: Finished/Not finished, Read as, author, rating, year read, pages; date/rating/title/author/pages) remembered per member on device. Empty Library shows lamp over shelf + search way.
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
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onWindowPointerDown, true)
  window.removeEventListener('pointermove', onSwipeMove, true)
  window.removeEventListener('pointerup', onSwipeUp, true)
  window.removeEventListener('pointercancel', onSwipeCancel, true)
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
/** Filter and sort sheets, opened by the round buttons in the tabs row. */
const filterOpen = ref(false)
const sortOpen = ref(false)
const chips = computed(() => activeFilters(segment.value, view.value, { genres: genres.value !== null }))
const sort = computed(() => sortFor(segment.value, view.value.sort))
const sortName = computed(() => t(`library.view.sortKey.${sort.value.key === 'dateRead' && segment.value === 'reading' ? 'dateStarted' : sort.value.key}`))
const sortChanged = computed(() => !isDefaultSort(segment.value, view.value.sort))
const filterLabel = computed(() => (chips.value.length ? t('library.view.filterCount', { count: chips.value.length }) : t('library.view.filter')))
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
/** Whether the year headings pin under the status bar (date-read sort, grouped by year). */
const pinnedYears = computed(() => years.value.some((group) => group.year !== null))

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
  <div>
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
        <div
          v-if="base.length"
          role="group"
          :aria-label="t('library.view.label')"
          class="flex shrink-0 items-center"
          data-testid="library.view"
        >
          <UiRoundButton
            :label="filterLabel"
            :pressed="chips.length > 0"
            data-testid="library.view.filter"
            @click="filterOpen = true"
          >
            <!-- Swap to icon="filter" once @fabkho/ui ships the filter icon: a crisp Lucide funnel, 20 px, stroke 2. -->
            <span class="filter-face relative inline-flex items-center justify-center">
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
                <path d="M4 5h16l-6.2 7.2V19l-3.6-1.8v-5z" />
              </svg>
              <span
                v-if="chips.length"
                class="filter-count figures"
                data-testid="library.view.filterCount"
                aria-hidden="true"
              >{{ chips.length }}</span>
            </span>
          </UiRoundButton>
          <UiRoundButton
            icon="sort"
            :label="t('library.view.sortBy', { sort: sortName })"
            :pressed="sortChanged"
            data-testid="library.view.sort"
            @click="sortOpen = true"
          />
        </div>
      </div>

      <div
        :id="panelId"
        role="tabpanel"
        :aria-labelledby="tabId(segment)"
      >
        <!-- Active filters of the chosen list (#169), directly under the tabs row, plus their two sheets. -->
        <LibraryViewBar
          v-if="base.length"
          v-model:filter-open="filterOpen"
          v-model:sort-open="sortOpen"
          :status="segment"
          :view="view"
          :entries="base"
          :genres="genres"
        />

        <!-- The swipe surface: everything under the tabs row and active chips, never the tabs, the round actions, fields or a sheet. -->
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
                 its `since` line takes the slot the pace line held, and the cover keeps the Library's own `md` width. -->
                <ReadingCard
                  class="surface entry-surface"
                  :entry="entry"
                  :eager="index < 4"
                  scope="library"
                  cover="md"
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
            <!-- Edge-to-edge status bar strip above the pinned year: the year keeps its safe-area top, and this
                 fixed veil covers the inset with the Book sheet's masked top-edge blur, falling to the solid surface
                 so scrolling rows never show raw under the clock and there is no seam against the pinned header. -->
            <div
              v-if="pinnedYears"
              class="year-veil pointer-events-none"
              data-testid="library.yearVeil"
              aria-hidden="true"
              inert
            >
              <div class="year-veil__layer year-veil__layer--1" />
              <div class="year-veil__layer year-veil__layer--2" />
              <div class="year-veil__layer year-veil__layer--3" />
              <div class="year-veil__layer year-veil__layer--4" />
              <div class="year-veil__tint" />
              <div class="year-veil__fallback" />
            </div>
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
/* A pinned year sits under the status bar, not behind it; read through the inset
   token so a screenshot run can stand in the phone's bar. */
.year {
  top: var(--safe-area-top);
}

/* The edge-to-edge strip above a pinned year: the Book sheet's masked top-edge blur
   (components/book/DetailSheet.vue) in a short band, tinted toward the surface and
   falling to solid surface before the year header, so rows scrolling under the clock
   never show raw and there is no seam with the pinned header. Glass off and reduced
   transparency use the opaque surface instead. */
.year-veil {
  position: fixed;
  inset: 0 0 auto;
  z-index: 20;
  height: var(--safe-area-top);
  max-width: var(--size-max-content);
  margin-inline: auto;
  pointer-events: none;
}
.year-veil__layer,
.year-veil__tint,
.year-veil__fallback {
  position: absolute;
  inset: 0;
}
.year-veil__layer--1 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.045 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.045 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 78%, transparent 100%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 78%, transparent 100%);
}
.year-veil__layer--2 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.13 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.13 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 55%, transparent 82%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 55%, transparent 82%);
}
.year-veil__layer--3 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.34 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.34 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 30%, transparent 58%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 30%, transparent 58%);
}
.year-veil__layer--4 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.9 * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.9 * var(--glass-scale, 1)));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, transparent 32%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, transparent 32%);
}
.year-veil__tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--color-surface) 72%, transparent) 0%,
    var(--color-surface) 60%
  );
}
html[data-glass='medium'] .year-veil__tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--color-surface) 86%, transparent) 0%,
    var(--color-surface) 55%
  );
}
.year-veil__fallback {
  display: none;
  background: var(--color-surface);
}
html[data-glass='off'] .year-veil__layer,
html[data-glass='off'] .year-veil__tint {
  display: none;
}
html[data-glass='off'] .year-veil__fallback {
  display: block;
}
@media (prefers-reduced-transparency: reduce) {
  .year-veil__layer,
  .year-veil__tint {
    display: none;
  }
  .year-veil__fallback {
    display: block;
  }
}

/* The Status tabs and the two round view actions share one row: the tablist takes the
   room that is left, the actions stay put at the right, never wrapping or scrolling
   sideways at 320–390. The labels tighten at the narrow widths so the row fits. */
.library-tabs {
  gap: var(--spacing-xxs);
}
.library-tablist {
  justify-content: space-between;
  gap: var(--spacing-xs);
}
.segment {
  gap: var(--spacing-xxs);
  padding-inline: 0;
  font-size: var(--text-caption);
  line-height: var(--text-caption--line-height);
  letter-spacing: -0.01em;
}
.tab-count {
  font-size: var(--text-caption);
}
@media (max-width: 380px) {
  .library-tablist {
    gap: 0;
  }

  .segment {
    gap: 1px;
    font-size: 0.75rem;
  }

  .tab-count {
    font-size: var(--text-footnote);
  }
}
@media (max-width: 340px) {
  .library-tabs {
    margin-right: calc(-1 * var(--spacing-xs));
    gap: 0;
  }

  .segment {
    font-size: 0.6875rem;
  }

  .tab-count {
    font-size: var(--text-meta);
  }
}

/* The round Filter button's face is an inline Lucide funnel until @fabkho/ui ships `filter`
   (then UiRoundButton's icon prop replaces it). The count rides the face's corner while filters set. */
.filter-face {
  display: inline-flex;
}
.filter-count {
  position: absolute;
  top: -6px;
  right: -6px;
  display: inline-flex;
  min-width: 16px;
  height: 16px;
  padding-inline: 3px;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  background: var(--color-ink);
  color: var(--color-surface);
  font-size: 10px;
  line-height: 1;
  box-shadow: 0 0 0 var(--stroke-hairline) var(--color-surface);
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
