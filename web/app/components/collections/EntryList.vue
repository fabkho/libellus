<script setup lang="ts">
// A Collection's Books in her order (D's collection): numbered rows with cover, serif title, author, Status and a grip (a button; arrows and Home/End move, a live region announces). Dragging lifts 1:1 and others glide over `quick`, holding lifts too, and tapping opens the Book (physics in composables/useDragReorder.ts). With `sorted` rows are not for moving: no grip, holding does nothing.
import { durationToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import type { CollectionErrorCode } from '~/data/collections'
import type { LibraryEntry } from '~/data/library'
import { useCollectionListMotion } from '~/composables/useCollectionListMotion'
import { offsetsFor, useDragReorder } from '~/composables/useDragReorder'
import { useBookStore } from '~/stores/book'
import { useCollectionsStore } from '~/stores/collections'
import {
  SWIPE_ACTION_WIDTH, SWIPE_HYSTERESIS, settleTarget, shouldCommit, swipeIntent, swipeInverse, swipeMap, swipeVelocityOf,
  type SwipeSample,
} from '~/utils/swipeRow'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const props = defineProps<{ collectionId: string; entries: readonly LibraryEntry[]; sorted?: boolean }>()

const { t } = useI18n()
const collections = useCollectionsStore()
const books = useBookStore()
// A move saves the order, offline too: it waits to sync (#93).

const hintId = useId()

const authorsOf = (entry: LibraryEntry) => formatAuthors(entry.book.authors, t('common.etAl'))
/** The words of the Book on a row, for the live region. */
const titleAt = (index: number) => props.entries[index]?.book.title ?? ''
/** What the polite live region says: the drag, the hold and the keyboard all word it. */
const announcement = ref('')
const openId = ref<string | null>(null)
const removingIds = reactive(new Set<string>())
const removedIds = new Set<string>()
const removeError = ref<CollectionErrorCode | null>(null)
const isOpen = (id: string) => openId.value === id
const isRemoving = (id: string) => removingIds.has(id)
const railId = (id: string) => `${hintId}-rail-${id}`

// ------------------------------------------------------------------- drag

const group = useTemplateRef<{ $el: HTMLOListElement }>('group')
const list = computed(() => group.value?.$el)
const { enterRow, leaveRow, clearRow } = useCollectionListMotion(list, () => props.entries.map(entry => entry.id).join())

/**
 * Each row's layout top and height in page coordinates, ignoring the drag's transforms: the `<ol>`'s
 * own rows, so measuring while rows are lifted or shifted still reports where they belong.
 */
function rowRects() {
  const listEl = list.value
  if (!listEl) return []
  const top = listEl.getBoundingClientRect().top + window.scrollY
  // A leaving row still occupies space but is no longer in the order the grip moves.
  return [...listEl.querySelectorAll<HTMLElement>(':scope > li')]
    .filter(row => !row.inert)
    .map(row => ({ top: top + row.offsetTop, height: row.offsetHeight }))
}

const { drag, settling, still, gripDown, rowDown, contextmenu, clickCapture, rowTouchmove } = useDragReorder({
  count: () => props.entries.length,
  rows: rowRects,
  // A removal can change the drag's indices before it lands.
  canLift: () => !props.sorted && !removingIds.size,
  // The move reaches the store from here, never from the composable (which holds nothing of this app):
  // `move` takes the entry's id, so a list that changed under the finger never moves the wrong Book.
  onCommit: (from, to) => {
    const entry = props.entries[from]
    if (entry) collections.move(props.collectionId, entry.id, to)
  },
  announce: (message) => (announcement.value = message),
  title: titleAt,
  msgs: {
    lifted: (title) => t('collection.lifted', { title }),
    moved: (title, _from, to) => t('collection.moved', { title, place: to + 1, count: props.entries.length }),
    dropped: t('collection.dropped'),
  },
})

// The list's own non-passive `touchmove`: while a row is lifted the finger moves the row, not the page. It
// goes on here (the composable hands the handler over), and both listeners the composable made for the
// window and this one are taken off in a single `onBeforeUnmount`.
onMounted(() => list.value?.addEventListener('touchmove', rowTouchmove, { passive: false }))
onBeforeUnmount(() => list.value?.removeEventListener('touchmove', rowTouchmove))

/** A row's number: where it is, or while a row is being dragged, where it will be. */
function place(index: number): string {
  const current = drag.value
  let at = index
  if (current) {
    if (index === current.index) at = current.target
    else if (current.target > current.index && index > current.index && index <= current.target) at = index - 1
    else if (current.target < current.index && index >= current.target && index < current.index) at = index + 1
  }
  return String(at + 1).padStart(2, '0')
}

/**
 * Where every row sits, from `offsetsFor`: worked out once per change of the drag (the finger, a place, the
 * landing), not once per row per render.
 */
const offsets = computed(() => {
  const current = drag.value
  return current ? offsetsFor(current.rows, current.index, current.target, current.dy) : []
})

/** A row's style: its place in that table, or nothing at all while no row is lifted. */
function rowStyle(index: number) {
  const offset = offsets.value[index] ?? 0
  return offset ? { transform: `translateY(${offset}px)` } : undefined
}

// ------------------------------------------------------------- swipe paint

function rowFor(id: string) {
  return list.value?.querySelector<HTMLElement>(`:scope > li[data-entry="${id}"]:not([inert])`)
}

function swipeParts(row: HTMLElement) {
  const track = row.querySelector<HTMLElement>('.track')
  const rail = row.querySelector<HTMLElement>('.rail')
  const action = rail?.querySelector<HTMLButtonElement>('.remove-action')
  if (!track || !rail || !action) return
  return { row, track, rail, action, width: row.offsetWidth || track.offsetWidth || 320 }
}

type SwipeParts = NonNullable<ReturnType<typeof swipeParts>>

// Only the track moves horizontally; the rail's width is the exposed gap, so its colour stays off the row text.
function paint({ track, rail, action, width }: SwipeParts, exposed: number) {
  track.style.transform = exposed ? `translateX(${-exposed}px)` : ''
  rail.style.width = exposed > 0 ? `${Math.min(width, exposed)}px` : '0px'
  action.style.transform = exposed > 0 ? `translateX(${Math.max(0, SWIPE_ACTION_WIDTH - exposed)}px)` : ''
}

const settles = new Map<HTMLElement, () => void>()

function settle(parts: SwipeParts, target: number) {
  const { row, track, rail, action } = parts
  settles.get(row)?.()
  if (!prefersReducedMotion()) {
    const timing = 'var(--duration-quick) var(--ease-standard)'
    track.style.transition = action.style.transition = `transform ${timing}`
    rail.style.transition = `width ${timing}`
    const finish = () => {
      window.clearTimeout(timer)
      track.removeEventListener('transitionend', onEnd)
      track.style.transition = rail.style.transition = action.style.transition = ''
      settles.delete(row)
    }
    const onEnd = (event: TransitionEvent) => {
      if (event.target === track && event.propertyName === 'transform') finish()
    }
    const timer = window.setTimeout(finish, durationToken('quick') + 80)
    track.addEventListener('transitionend', onEnd)
    settles.set(row, finish)
  }
  paint(parts, target)
}

function closeOpenRow() {
  if (!openId.value) return
  const row = rowFor(openId.value)
  openId.value = null
  if (!drag.value) announcement.value = ''
  if (!row) return
  const parts = swipeParts(row)
  if (!parts) return
  if (parts.rail.contains(document.activeElement)) row.querySelector<HTMLElement>('.swipe-toggle')?.focus({ preventScroll: true })
  settle(parts, 0)
}

function reveal(entry: LibraryEntry) {
  const row = rowFor(entry.id)
  const parts = row && swipeParts(row)
  if (!parts) return
  if (!isOpen(entry.id)) {
    closeOpenRow()
    openId.value = entry.id
    announcement.value = t('collection.actionsOpened', { title: entry.book.title })
  }
  settle(parts, SWIPE_ACTION_WIDTH)
}

// ------------------------------------------------------------- membership

async function commitRemove(entry: LibraryEntry, index: number, fromSwipe = false) {
  const { id, book } = entry
  if (isRemoving(id) || drag.value || settling.value) return
  if (fromSwipe) navigator.vibrate?.(10)
  removingIds.add(id)
  removeError.value = null
  const nextId = props.entries[index + 1]?.id ?? props.entries[index - 1]?.id
  // Removing the last Book unmounts this list. Keep the original page's Add button, not a later page's.
  const add = document.querySelector<HTMLElement>('[data-testid="collection.add"]')
  const code = await collections.removeEntry(props.collectionId, id).catch(() => 'unknown' as const)
  removingIds.delete(id)
  removeError.value = code
  if (code !== null) {
    reveal(entry)
    return
  }
  if (isOpen(id)) openId.value = null
  removedIds.add(id)
  announcement.value = t('collection.removedRow', { title: book.title })
  await nextTick()
  const next = nextId && rowFor(nextId)
  const focus = next && next.querySelector<HTMLElement>('.book, .swipe-toggle')
  if (focus) focus.focus()
  else if (add?.isConnected) add.focus()
}

watch(() => props.entries.map(entry => entry.id), (ids) => {
  if (openId.value && !ids.includes(openId.value)) openId.value = null
  if (gesture && !ids.includes(gesture.id)) gesture.stop()
  for (const row of settles.keys()) {
    if (row.inert || !row.isConnected) settles.get(row)?.()
  }
  for (const entry of props.entries) {
    if (!removedIds.delete(entry.id)) continue
    if (isOpen(entry.id)) openId.value = null
    const row = rowFor(entry.id)
    const parts = row && swipeParts(row)
    if (parts) paint(parts, 0)
    announcement.value = t('collection.restoredRow', { title: entry.book.title })
  }
}, { flush: 'post' })

// ------------------------------------------------------------- the pointer

// Gesture coordinates stay outside Vue. A touch can still become a hold until it crosses the slop.
let gesture: { id: string; stop: () => void } | undefined
let swallowUntil = 0

function onClickCapture(event: MouseEvent) {
  clickCapture(event)
  if (event.detail === 0 || performance.now() >= swallowUntil) return
  swallowUntil = 0
  event.preventDefault()
  event.stopPropagation()
}

function onSurfaceDown(event: PointerEvent, entry: LibraryEntry, index: number) {
  const target = event.target
  if (!(target instanceof Element) || target.closest('button')) return
  if (event.button !== 0 || !event.isPrimary || gesture || drag.value || settling.value || isRemoving(entry.id)) return
  const surface = event.currentTarget as HTMLElement
  const row = surface.closest<HTMLElement>('li')
  if (!row || row.inert) return
  const parts = swipeParts(row)
  if (!parts) return

  // PressLink activates on mouse down. Wait for its click instead; touch and pen still preload and arm the hold.
  if (event.pointerType === 'mouse' && target.closest('a')) {
    event.stopPropagation()
    books.prefetch(entry.book.id)
  }
  const dismiss = openId.value !== null
  if (!isOpen(entry.id)) closeOpenRow()
  const { pointerId, clientX: x0, clientY: y0 } = event
  const { track, width } = parts
  const transform = getComputedStyle(track).transform
  const start = transform === 'none' ? 0 : -new DOMMatrixReadOnly(transform).m41
  settles.get(row)?.()
  paint(parts, start)

  const listeners = new AbortController()
  const hist: SwipeSample[] = []
  let grab: number | undefined
  let exposed = start
  let travel = swipeInverse(start, width)
  let releaseMessage = ''

  const stop = () => {
    listeners.abort()
    gesture = undefined
    row.removeAttribute('data-swiping')
    row.removeAttribute('data-swipe-commit')
    if (releaseMessage && announcement.value === releaseMessage) announcement.value = ''
    // A hold captures on the li. Never release its pointer.
    if (grab !== undefined && surface.hasPointerCapture?.(pointerId)) surface.releasePointerCapture(pointerId)
  }

  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return
    if (grab === undefined) {
      const dx = e.clientX - x0
      const intent = swipeIntent(dx, e.clientY - y0)
      if (intent === 'pending') return
      if (intent === 'scroll' || drag.value || settling.value) {
        stop()
        swallowUntil = performance.now() + 400
        if (isOpen(entry.id)) closeOpenRow()
        else if (start) settle(parts, 0)
        return
      }
      // LTR: subtract the hysteresis, then follow leftward travel from the interrupted position.
      grab = -(x0 + Math.sign(dx) * SWIPE_HYSTERESIS) - swipeInverse(start, width)
      try {
        surface.setPointerCapture(pointerId)
      } catch {
        // The window listeners still own the gesture if capture is unavailable.
      }
      row.setAttribute('data-swiping', '')
    }
    travel = -e.clientX - grab
    exposed = swipeMap(travel, width)
    paint(parts, exposed)
    hist.push([performance.now(), exposed])
    if (hist.length > 5) hist.shift()
    const commit = shouldCommit(travel, width)
    row.toggleAttribute('data-swipe-commit', commit)
    if (commit && !releaseMessage) {
      releaseMessage = t('collection.releaseToRemove', { title: entry.book.title })
      announcement.value = releaseMessage
    } else if (!commit && releaseMessage && announcement.value === releaseMessage) {
      announcement.value = ''
    }
  }

  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return
    stop()
    if (e.type === 'pointercancel') {
      const target = isOpen(entry.id) ? SWIPE_ACTION_WIDTH : 0
      if (exposed !== target) settle(parts, target)
      return
    }
    if (grab !== undefined || dismiss) swallowUntil = performance.now() + 400
    if (grab === undefined) {
      if (isOpen(entry.id)) closeOpenRow()
      else if (start) settle(parts, 0)
      return
    }
    if (shouldCommit(travel, width)) {
      void commitRemove(entry, index, true)
    } else if (settleTarget({ exposed, velocity: swipeVelocityOf(hist) })) {
      reveal(entry)
    } else if (isOpen(entry.id)) {
      closeOpenRow()
    } else {
      settle(parts, 0)
    }
  }

  gesture = { id: entry.id, stop }
  const { signal } = listeners
  window.addEventListener('pointermove', move, { signal })
  window.addEventListener('pointerup', end, { signal })
  window.addEventListener('pointercancel', end, { signal })
}

function cancelSwipe() {
  if (gesture) {
    const row = rowFor(gesture.id)
    gesture.stop()
    if (!drag.value) swallowUntil = performance.now() + 400
    const parts = row && swipeParts(row)
    if (parts && !openId.value) paint(parts, 0)
  }
  closeOpenRow()
}

watch(drag, current => {
  if (current) cancelSwipe()
})

function onOutsideDown(event: PointerEvent) {
  swallowUntil = 0
  const target = event.target
  if (!openId.value || !(target instanceof Element) || rowFor(openId.value)?.contains(target)) return
  // Another row's body must remember this was a dismissing tap, not a Book activation.
  if (list.value?.contains(target) && target.closest('.surface') && !target.closest('button')) return
  closeOpenRow()
}

let listening: AbortController | undefined

function listen() {
  if (listening) return
  listening = new AbortController()
  const { signal } = listening
  document.addEventListener('pointerdown', onOutsideDown, { capture: true, signal })
  window.addEventListener('scroll', cancelSwipe, { passive: true, signal })
}

function detach() {
  listening?.abort()
  listening = undefined
  cancelSwipe()
  for (const finish of settles.values()) finish()
}

onMounted(listen)
onActivated(listen)
onDeactivated(detach)
onBeforeUnmount(detach)

// --------------------------------------------------------------- keyboard

async function onKeydown(event: KeyboardEvent, index: number) {
  const count = props.entries.length
  const to =
    event.key === 'ArrowUp' ? index - 1
    : event.key === 'ArrowDown' ? index + 1
    : event.key === 'Home' ? 0
    : event.key === 'End' ? count - 1
    : null
  if (to === null) return
  event.preventDefault()
  if (to < 0 || to >= count || to === index || drag.value || removingIds.size) return
  closeOpenRow()
  const entry = props.entries[index]
  if (!entry) return
  collections.move(props.collectionId, entry.id, to)
  announcement.value = t('collection.moved', { title: entry.book.title, place: to + 1, count })
  // The focus stays with the Book it moved.
  await nextTick()
  list.value?.querySelector<HTMLElement>(`[data-entry="${entry.id}"] [data-grip]`)?.focus()
}

function onToggleKeydown(event: KeyboardEvent, entry: LibraryEntry) {
  if (isRemoving(entry.id) || drag.value || settling.value) return
  const toggle = event.key === 'Enter' || event.key === ' '
  if (!toggle && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  if (event.repeat) return
  if (event.key === 'ArrowLeft' || (toggle && !isOpen(entry.id))) reveal(entry)
  else if (isOpen(entry.id)) closeOpenRow()
}

function onToggleClick(event: MouseEvent, entry: LibraryEntry) {
  if (event.detail !== 0 || isRemoving(entry.id) || drag.value || settling.value) return
  if (isOpen(entry.id)) closeOpenRow()
  else reveal(entry)
}

// Escape and removal work from the toggle, the rail, the grip and the link alike.
function onRowKeydown(event: KeyboardEvent, entry: LibraryEntry, index: number) {
  if (event.defaultPrevented || !isOpen(entry.id)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    closeOpenRow()
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    void commitRemove(entry, index)
  }
}
</script>

<template>
  <div
    class="arrive"
    :style="{ '--swipe-action-width': `${SWIPE_ACTION_WIDTH}px` }"
  >
    <UiListMotion
      ref="group"
      tag="ol"
      still
      class="relative list-none"
      :class="(drag || still) && 'select-none'"
      data-testid="collection.entries"
      @enter="enterRow"
      @after-enter="clearRow"
      @enter-cancelled="clearRow"
      @leave="leaveRow"
      @after-leave="clearRow"
      @leave-cancelled="clearRow"
    >
      <li
        v-for="(entry, index) in entries"
        :key="entry.id"
        class="row relative rounded-md"
        :class="[
          drag?.index === index && 'lifted',
          drag && drag.index !== index && 'making-room',
          drag?.index === index && settling && 'settling',
          still && 'still',
        ]"
        :style="rowStyle(index)"
        :data-entry="entry.id"
        :data-open="isOpen(entry.id) || undefined"
        data-testid="collection.entry"
        @pointerdown="rowDown($event, index)"
        @click.capture="onClickCapture"
        @keydown="onRowKeydown($event, entry, index)"
        @contextmenu="contextmenu"
      >
        <div
          class="track"
          data-testid="collection.swipeTrack"
        >
          <div
            class="surface relative flex items-center gap-ms rounded-md pl-sm"
            :class="sorted && 'pr-sm'"
            data-testid="collection.swipeSurface"
            @pointerdown.capture="onSurfaceDown($event, entry, index)"
            @dragstart.prevent
          >
            <BookLink
              :to="`/book/${entry.book.id}`"
              origin="standard"
              class="book flex min-w-0 flex-1 items-center gap-ms py-sm"
              data-testid="collection.entryLink"
              :aria-disabled="isRemoving(entry.id) || undefined"
              @press="books.prefetch(entry.book.id)"
            >
              <span
                class="index figures w-(--size-star-lg) shrink-0 text-meta text-ink-faint"
                aria-hidden="true"
              >{{ place(index) }}</span>
              <UiBookCover
                decorative
                :title="entry.book.title"
                :authors="entry.book.authors"
                v-bind="coverImage(entry.book, 'xs', coverHosts)"
                :thumbhash="entry.book.coverThumbhash"
                :colors="entry.book.coverColors"
                size="xs"
                :eager="index < 10"
              />
              <span class="flex min-w-0 flex-1 flex-col gap-xxs">
                <span
                  class="book-title title-wrap text-body-large"
                  data-testid="collection.entryTitle"
                >{{ entry.book.title }}</span>
                <span class="flex min-w-0 items-center gap-sm text-caption text-ink-muted">
                  <span class="truncate">{{ authorsOf(entry) }}</span>
                  <span
                    class="dot shrink-0"
                    aria-hidden="true"
                  />
                  <span
                    class="shrink-0"
                    :class="entry.status === 'reading' ? 'text-accent-ink' : 'text-ink-faint'"
                  >{{ t(`status.${entry.status}`) }}</span>
                </span>
              </span>
            </BookLink>
            <button
              v-if="!sorted"
              type="button"
              class="grip flex size-(--size-touch) shrink-0 items-center justify-center rounded-pill disabled:opacity-50"
              :class="drag?.index === index ? 'text-ink' : 'text-ink-ghost'"
              :aria-label="t('collection.move', { title: entry.book.title })"
              :aria-describedby="hintId"
              data-grip
              data-testid="collection.grip"
              @pointerdown="gripDown($event, index)"
              @keydown="onKeydown($event, index)"
              @click.prevent
            >
              <UiIcon
                name="grip"
                :size="18"
              />
            </button>
            <button
              type="button"
              class="swipe-toggle"
              data-testid="collection.removeToggle"
              :aria-label="t('collection.actionsLabel', { title: entry.book.title })"
              :aria-expanded="isOpen(entry.id) ? 'true' : 'false'"
              :aria-controls="railId(entry.id)"
              aria-keyshortcuts="ArrowLeft"
              @pointerdown.stop
              @keydown="onToggleKeydown($event, entry)"
              @click="onToggleClick($event, entry)"
            >
              {{ t('collection.actions') }}
            </button>
          </div>
        </div>
        <div
          :id="railId(entry.id)"
          class="rail"
          data-testid="collection.rail"
          :inert="!isOpen(entry.id) || undefined"
          :aria-hidden="!isOpen(entry.id) ? 'true' : undefined"
        >
          <button
            type="button"
            class="remove-action"
            data-testid="collection.remove"
            :aria-label="t('collection.removeLabel', { title: entry.book.title })"
            :tabindex="isOpen(entry.id) ? 0 : -1"
            :disabled="!isOpen(entry.id)"
            :aria-busy="isRemoving(entry.id) ? 'true' : undefined"
            @pointerdown.stop
            @click="commitRemove(entry, index)"
          >
            <UiIcon
              name="trash"
              :size="20"
            />
            <span class="remove-label">{{ t('collection.remove') }}</span>
          </button>
        </div>
      </li>
    </UiListMotion>
    <p
      v-if="removeError"
      role="alert"
      class="mt-sm px-sm text-caption text-error"
      data-testid="collection.removeError"
    >
      {{ t(`collections.error.${removeError}`) }}
    </p>
    <p
      v-if="!sorted"
      :id="hintId"
      class="sr-only"
    >
      {{ t('collection.moveHint') }}
    </p>
    <p
      class="sr-only"
      aria-live="polite"
      data-testid="collection.announcement"
    >
      {{ announcement }}
    </p>
  </div>
</template>

<style scoped>
/* PageReveal skips .arrive blocks. Here the surfaces arrive, never the whole list too. */
.arrive {
  animation: none;
}

@media (prefers-reduced-motion: no-preference) {
  .row .surface[data-entry-intro] {
    animation: entry-in var(--duration-standard) var(--ease-standard) var(--entry-delay) backwards;
  }

  .row[data-entry-motion='enter'] .surface {
    animation: entry-in var(--duration-standard) var(--ease-standard) backwards;
    --entry-opacity: 1;
  }

  .row[data-entry-motion='leave'] .surface {
    animation: entry-out var(--duration-exit) var(--ease-exit) forwards;
  }

  .row:not(.lifted, .making-room, .still) .surface {
    transition: scale var(--duration-instant) var(--ease-standard);
  }

  .row:not(.lifted, .making-room, .still) .surface:has(> .book:active) {
    scale: 0.99;
  }
}

@keyframes entry-in {
  from {
    opacity: var(--entry-opacity, 0);
    transform: translateY(var(--spacing-sm)) scale(0.98);
  }
}

@keyframes entry-out {
  to {
    transform: translateY(var(--spacing-xs)) scale(0.98);
  }
}

@media (hover: hover) {
  .row:not(.lifted, .making-room, .still) .surface:has(> .book:hover) {
    background-color: var(--color-fill);
  }
}

.row:not(.lifted, .making-room, .still) .surface:has(> .book:active) {
  background-color: var(--color-fill-strong);
}

.row {
  overflow: hidden;
  transition: transform var(--duration-quick) var(--ease-standard);
}

.rail,
.track,
.remove-action {
  transition: none;
}

.track {
  position: relative;
  z-index: 1;
}

.surface {
  touch-action: pan-y;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

.rail {
  position: absolute;
  z-index: 0;
  top: 0;
  right: 0;
  bottom: 0;
  width: 0;
  overflow: hidden;
  background: var(--color-error);
}
.remove-action {
  position: absolute;
  top: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  align-items: center;
  justify-content: center;
  width: var(--swipe-action-width);
  height: 100%;
  min-height: var(--size-touch);
  overflow-wrap: anywhere;
  color: var(--color-on-ink);
  background: var(--color-error);
  transform: translateX(var(--swipe-action-width));
}

.remove-label {
  font-size: var(--text-meta);
  font-weight: var(--font-weight-medium);
  line-height: 1;
  letter-spacing: 0.01em;
  text-align: center;
}

/* The Vue Bits hover wash: 8 % of the action's own ink, in an overlay so a theme change never cross-fades the fill. */
.remove-action::after {
  position: absolute;
  inset: 0;
  content: '';
  background: currentColor;
  opacity: 0;
  pointer-events: none;
}

@media (hover: hover) {
  .remove-action:not(:disabled):hover::after {
    opacity: 0.08;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .remove-action:not(:disabled) {
    transition: scale var(--duration-instant) var(--ease-standard);
  }

  .remove-action::after {
    transition: opacity var(--duration-instant) var(--ease-standard);
  }

  .remove-action:not(:disabled):active {
    scale: 0.97;
  }
}

.remove-action:focus-visible {
  outline: var(--stroke-focus) solid currentColor;
  outline-offset: calc(-1 * var(--spacing-xs));
}

.swipe-toggle {
  position: absolute;
  top: 50%;
  right: calc(var(--size-touch) + var(--spacing-sm));
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.swipe-toggle:focus-visible {
  width: auto;
  height: auto;
  min-height: var(--size-touch);
  padding-inline: var(--spacing-ms);
  overflow: visible;
  color: var(--color-ink);
  font-size: var(--text-caption);
  white-space: nowrap;
  background: var(--color-surface-raised);
  border-radius: var(--radius-pill);
  transform: translateY(-50%);
  clip-path: none;
}

/* A hairline between rows, from the cover on, as in a list (the index column is a large star wide). */
.row + .row .surface::before {
  position: absolute;
  top: 0;
  right: var(--spacing-sm);
  left: calc(var(--spacing-sm) + var(--size-star-lg) + var(--spacing-ms));
  height: var(--stroke-hairline);
  content: '';
  background: var(--color-hairline);
}

/* The row under the finger: raised over the others, a little larger, no transition but the finger's. */
.lifted {
  z-index: 2;
  background: var(--color-surface-sheet);
  box-shadow:
    inset 0 0 0 var(--stroke-hairline) var(--color-hairline-strong),
    var(--shadow-sheet);
  transition: none;
  scale: 1.035;
}

.row.lifted .surface::before,
.lifted + .row .surface::before {
  display: none;
}

.lifted .index {
  color: var(--color-accent);
}

.settling {
  transition: transform var(--duration-quick) var(--ease-standard);
}

/* Vue probes a clone with the move class. Don't let the drag transition enable FLIP. */
.row.list-motion-still,
.still {
  transition: none;
}

/* Holding a row lifts it: no text selection or link menu on the way. */
.row {
  -webkit-touch-callout: none;
  user-select: none;
}

.grip {
  touch-action: none;
  cursor: grab;
}

.lifted .grip {
  cursor: grabbing;
}

.dot {
  width: var(--spacing-xxs);
  height: var(--spacing-xxs);
  border-radius: var(--radius-pill);
  background: currentColor;
}

@media (prefers-reduced-motion: reduce) {
  .lifted {
    scale: none;
  }

  .row,
  .settling,
  .rail,
  .track,
  .remove-action {
    transition: none;
  }
}
</style>
