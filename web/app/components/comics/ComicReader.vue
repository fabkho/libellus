<script setup lang="ts">
// Full-page comic reader surface (U1). A thin Vue binding over reader.ts/surface.ts/render.ts:
// consumes one PageDocument, presents the visible lease(s), and turns keyboard, pointer, touch,
// wheel/scroll and visible controls into navigation/fit/zoom/rotation/jump actions. It owns no
// Book route, store, locale, PWA or panel state. Copy comes by `words` prop (defaults declared in
// words.ts) so I1 can pass localized strings for the message keys listed there.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PageDocument, ReadingDirection } from '@libellus/reader-engine/types'
import ComicPage from './ComicPage.vue'
import { createComicReader, type ComicReaderOptions } from './reader'
import type { ComicFit, ComicMode, ComicSettled, ComicSpreadMode, ComicSurfaceError } from './surface'
import { errorWords, formatComicWords, resolveComicWords, type ComicReaderWords } from './words'
import { TAP_SLOP_PX, initialSurfaceReady } from './surface'

const props = withDefaults(
  defineProps<{
    source: PageDocument
    open?: boolean
    title?: string
    initialPage?: number
    initialOffsetFraction?: number
    initialRotation?: 0 | 90 | 180 | 270
    mode?: ComicMode
    fit?: ComicFit
    direction?: ReadingDirection | null
    spread?: ComicSpreadMode
    coverOffset?: 0 | 1 | null
    pairing?: 'cover' | 'offset' | null
    controlsOpen?: boolean
    words?: Partial<ComicReaderWords>
  }>(),
  { open: true },
)

const emit = defineEmits<{
  settled: [event: ComicSettled]
  close: []
  error: [error: ComicSurfaceError]
}>()

const words = computed<ComicReaderWords>(() => resolveComicWords(props.words))
const root = ref<HTMLElement | null>(null)
const viewportEl = ref<HTMLElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const jumpButton = ref<HTMLButtonElement | null>(null)
const jumpInput = ref<HTMLInputElement | null>(null)
const jumpValue = ref('')
const announcement = ref('')
const reducedMotion = ref(false)
const modalOpen = ref(false)

const initialWidth = typeof window !== 'undefined' && window.innerWidth >= 1 ? window.innerWidth : 390
const initialHeight = typeof window !== 'undefined' && window.innerHeight >= 1 ? window.innerHeight : 844

const options: ComicReaderOptions = {
  document: props.source,
  viewportWidth: initialWidth,
  viewportHeight: initialHeight,
  mode: props.mode,
  fit: props.fit,
  direction: props.direction ?? null,
  spread: props.spread,
  coverOffset: props.coverOffset ?? null,
  pairing: props.pairing ?? null,
  initialPage: props.initialPage,
  initialOffsetFraction: props.initialOffsetFraction,
  rotation: props.initialRotation ?? 0,
  controlsOpen: props.controlsOpen,
  onSettled: (event) => {
    announcement.value = announce(event)
    emit('settled', event)
  },
  onError: (safe) => emit('error', safe),
  onClose: () => {
    modalOpen.value = false
    emit('close')
  },
}

const reader = createComicReader(options)
const {
  mode,
  fit,
  zoom,
  rotation,
  pan,
  direction,
  settings,
  spreads,
  zoomed,
  pagedViews,
  verticalLayout,
  verticalViews,
  visibleRange,
  visiblePages,
  atStart,
  atEnd,
  currentOrdinal,
  controlsOpen,
  jumpOpen,
  jumpInvalid,
  error,
  pageCount,
  scrollTopTarget,
} = reader

function announce(event: ComicSettled): string {
  const count = event.pageCount
  const range = event.range
  const base =
    range.start === range.end
      ? formatComicWords(words.value.announceSingle, { page: range.start + 1, count })
      : formatComicWords(words.value.announceRange, { start: range.start + 1, end: range.end + 1, count })
  return event.label ? `${base} · ${event.label}` : base
}

const dialogLabel = computed(() => props.title ?? reader.manifest.metadata.title ?? words.value.readerLabel)
const pageText = computed(() => {
  const range = visibleRange.value
  const count = pageCount.value
  return range.start === range.end
    ? formatComicWords(words.value.pageSingle, { page: range.start + 1, count })
    : formatComicWords(words.value.pageRange, { start: range.start + 1, end: range.end + 1, count })
})
const zoomText = computed(() => formatComicWords(words.value.zoomLevel, { percent: Math.round(zoom.value * 100) }))
const jumpInvalidText = computed(() => formatComicWords(words.value.jumpInvalid, { count: pageCount.value }))
const errorText = computed(() => (error.value ? errorWords(words.value, error.value.code) : ''))
const pairingLabel = computed(() => (settings.value.coverOffset === 0 ? words.value.pairingOffset : words.value.pairingCover))
const showPairing = computed(() => spreads.value.spreadEnabled && pageCount.value > 1)

// Initial opening: one centered spinner/label until the first visible page/spread surface is
// actually mounted (not merely until the document resolves). Latched off for later turns.
const paintedOrdinals = ref<number[]>([])
function onPageReady(ordinal: number) {
  if (!paintedOrdinals.value.includes(ordinal)) paintedOrdinals.value = [...paintedOrdinals.value, ordinal]
}
const visibleSurfaceOrdinals = computed<readonly number[]>(() =>
  mode.value === 'paged' ? pagedViews.value.map((view) => view.ordinal) : visiblePages.value,
)
const firstReady = ref(false)
watch(
  [visibleSurfaceOrdinals, paintedOrdinals, error],
  () => {
    if (firstReady.value) return
    if (initialSurfaceReady(visibleSurfaceOrdinals.value, paintedOrdinals.value, Boolean(error.value))) firstReady.value = true
  },
  { immediate: true },
)
const initialLoading = computed(() => !firstReady.value && !error.value)

function altFor(ordinal: number): string {
  const label = reader.labelOf(ordinal)
  if (label) return label
  if (reader.manifest.hints.coverPage === ordinal) return words.value.cover
  return formatComicWords(words.value.pageLabel, { page: ordinal + 1 })
}

function verticalItemStyle(top: number, width: number, height: number) {
  const left = Math.max(0, (verticalLayout.value.viewportWidth - width) / 2)
  return { top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px` }
}

// ------------------------------------------------------------------ reduced motion

let motionQuery: MediaQueryList | null = null
function readReducedMotion() {
  reducedMotion.value = Boolean(motionQuery?.matches)
}
function onMotionChange() {
  readReducedMotion()
}

// ------------------------------------------------------------------ viewport measurement

let resizeObserver: ResizeObserver | null = null
function measureViewport() {
  const el = stage.value ?? scroller.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width >= 1 && rect.height >= 1) void reader.setViewport(rect.width, rect.height)
}
function onWindowResize() {
  measureViewport()
}

// ------------------------------------------------------------------ vertical scroll restore + settle

let restoringScroll = false
let scrollTimer: ReturnType<typeof setTimeout> | null = null
async function applyScrollTarget() {
  const el = scroller.value
  const target = scrollTopTarget.value
  if (!el || Math.abs(el.scrollTop - target) < 0.5) return
  restoringScroll = true
  el.scrollTop = target
  await nextTick()
  restoringScroll = false
}
function onVerticalScroll() {
  if (restoringScroll) return
  const el = scroller.value
  if (!el) return
  reader.setScrollTop(el.scrollTop)
  if (scrollTimer) clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    scrollTimer = null
    reader.settleScroll()
  }, 140)
}

// ------------------------------------------------------------------ pointer gestures (tap/swipe/pinch/pan)

interface TrackedPointer {
  x: number
  y: number
}
const pointers = new Map<number, TrackedPointer>()
let suppressUntilUp = false
let gesture: {
  startX: number
  startY: number
  startTime: number
  moved: boolean
  zoomedAtStart: boolean
  pinch: { startZoom: number; startDistance: number } | null
} | null = null

function pointerDistance(): number {
  const list = [...pointers.values()]
  if (list.length < 2) return 0
  return Math.hypot(list[0]!.x - list[1]!.x, list[0]!.y - list[1]!.y)
}
function pointerCenterRelative(): { x: number; y: number } {
  const list = [...pointers.values()]
  const clientX = list.length >= 2 ? (list[0]!.x + list[1]!.x) / 2 : (list[0]?.x ?? 0)
  const clientY = list.length >= 2 ? (list[0]!.y + list[1]!.y) / 2 : (list[0]?.y ?? 0)
  const el = mode.value === 'paged' ? stage.value : scroller.value
  const rect = el?.getBoundingClientRect()
  const width = rect?.width || initialWidth
  const height = rect?.height || initialHeight
  const left = rect?.left ?? 0
  const top = rect?.top ?? 0
  return { x: clientX - left - width / 2, y: clientY - top - height / 2 }
}
function localPoint(clientX: number, clientY: number): { x: number; y: number; width: number; height: number } {
  const el = mode.value === 'paged' ? stage.value : scroller.value
  const rect = el?.getBoundingClientRect()
  const width = rect?.width || initialWidth
  const height = rect?.height || initialHeight
  return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0), width, height }
}

function onPointerDown(event: PointerEvent) {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (mode.value === 'paged') (event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId)
  if (pointers.size === 1) {
    gesture = {
      startX: event.clientX,
      startY: event.clientY,
      startTime: Date.now(),
      moved: false,
      zoomedAtStart: zoomed.value,
      pinch: null,
    }
    suppressUntilUp = false
  } else if (pointers.size >= 2 && gesture) {
    suppressUntilUp = true
    gesture.moved = true
    gesture.pinch = { startZoom: zoom.value, startDistance: pointerDistance() }
  }
}

function onPointerMove(event: PointerEvent) {
  const previous = pointers.get(event.pointerId)
  if (!previous) return
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (!gesture) return
  if (gesture.pinch && pointers.size >= 2) {
    const distance = pointerDistance()
    if (distance > 0) reader.handlePinch(gesture.pinch.startZoom, gesture.pinch.startDistance, distance, pointerCenterRelative())
    return
  }
  const dx = event.clientX - gesture.startX
  const dy = event.clientY - gesture.startY
  if (Math.hypot(dx, dy) > TAP_SLOP_PX) gesture.moved = true
  if (gesture.zoomedAtStart && mode.value === 'paged' && pointers.size === 1) {
    reader.handlePanDrag(event.clientX - previous.x, event.clientY - previous.y)
  }
}

function endPointer(event: PointerEvent, cancelled: boolean) {
  const had = pointers.delete(event.pointerId)
  if (!had) return
  if (pointers.size > 0) {
    if (gesture?.pinch) suppressUntilUp = true
    return
  }
  if (suppressUntilUp) {
    suppressUntilUp = false
    gesture = null
    reader.settle('zoom')
    return
  }
  const active = gesture
  gesture = null
  if (!active || cancelled) return
  if (!active.moved) {
    const point = localPoint(event.clientX, event.clientY)
    reader.handleTap(point.x, point.y)
    return
  }
  if (active.zoomedAtStart) {
    reader.settle('zoom')
    return
  }
  reader.handleSwipe({
    dx: event.clientX - active.startX,
    dy: event.clientY - active.startY,
    durationMs: Date.now() - active.startTime,
  })
}
function onPointerUp(event: PointerEvent) {
  endPointer(event, false)
}
function onPointerCancel(event: PointerEvent) {
  endPointer(event, true)
}

// ------------------------------------------------------------------ keyboard / controls

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return
  if (event.key === 'Tab') return // focus trap stays with useModalLayer
  const action = reader.handleKey(event)
  if (action.type !== 'none') event.preventDefault()
}

function togglePairing() {
  void reader.setCoverOffset(settings.value.coverOffset === 0 ? 1 : 0)
}
function setMode(next: ComicMode) {
  void reader.setMode(next)
}
function setDirection(next: ReadingDirection) {
  void reader.setDirection(next)
}
function setFit(next: ComicFit) {
  void reader.setFit(next)
}
function zoomIn() {
  void reader.zoomIn()
}
function zoomOut() {
  void reader.zoomOut()
}
function resetZoom() {
  void reader.resetZoom()
}
function rotate() {
  void reader.rotate(90)
}
function submitJump() {
  const ok = reader.submitJump(jumpValue.value)
  if (ok) jumpValue.value = ''
}
function openJumpForm() {
  reader.openJump()
}
function retry() {
  void reader.refresh()
}
function closeReader() {
  modalOpen.value = false
  void reader.close()
}

watch(controlsOpen, (open) => {
  if (open) {
    void nextTick(() => measureViewport())
  } else if (jumpOpen.value) {
    reader.closeJump()
  }
})
watch(jumpOpen, async (open) => {
  if (open) {
    await nextTick()
    jumpInput.value?.focus({ preventScroll: true })
  } else if (jumpButton.value?.isConnected) {
    jumpButton.value.focus({ preventScroll: true })
  }
})
watch(
  () => props.open,
  (open) => {
    modalOpen.value = open
    if (!open) void reader.stop()
  },
)
watch([scroller, scrollTopTarget], () => {
  void nextTick(() => applyScrollTarget())
})

onMounted(async () => {
  modalOpen.value = props.open
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    readReducedMotion()
    motionQuery.addEventListener?.('change', onMotionChange)
  }
  window.addEventListener('resize', onWindowResize)
  if (typeof ResizeObserver !== 'undefined' && viewportEl.value) {
    resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect && rect.width >= 1 && rect.height >= 1) void reader.setViewport(rect.width, rect.height)
    })
    resizeObserver.observe(viewportEl.value)
  }
  measureViewport()
  await reader.start()
  await nextTick()
  measureViewport()
  await applyScrollTarget()
})

onBeforeUnmount(() => {
  if (scrollTimer) clearTimeout(scrollTimer)
  window.removeEventListener('resize', onWindowResize)
  motionQuery?.removeEventListener?.('change', onMotionChange)
  resizeObserver?.disconnect()
  void reader.stop()
})

// The modal layer (which itself registers useBackDismiss) gives the reader the app's inert
// background, focus trap/restore and system Back; Back and Escape close the topmost control
// (jump, then controls panel), then the reader.
useModalLayer(modalOpen, {
  elements: () => [root.value],
  initialFocus: () => root.value,
  close: () => {
    if (jumpOpen.value) reader.closeJump()
    else if (controlsOpen.value) reader.toggleControls(false)
    else closeReader()
  },
})
</script>

<template>
  <Teleport to="body">
    <div
      ref="root"
      class="comic-reader"
      :class="{ 'comic-reduce': reducedMotion }"
      role="dialog"
      aria-modal="true"
      :aria-label="dialogLabel"
      tabindex="-1"
      data-testid="comic.reader"
      :data-mode="mode"
      :data-direction="direction"
      :data-page="currentOrdinal"
      :data-fit="fit"
      :data-zoom="zoom.toFixed(2)"
      :data-rotation="rotation"
      :data-reduced-motion="reducedMotion || undefined"
      :aria-busy="initialLoading || undefined"
      @keydown="onKeydown"
    >
      <div v-if="initialLoading" class="comic-preparing" role="status" aria-busy="true" data-testid="comic.preparing">
        <UiSpinner :size="24" />
        <span>{{ words.preparing }}</span>
      </div>
      <div ref="viewportEl" class="comic-viewport">
        <div
          v-if="mode === 'paged'"
          ref="stage"
          class="comic-stage"
          data-testid="comic.stage"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
        >
          <ComicPage
            v-for="view in pagedViews"
            :key="`${view.ordinal}`"
            :ordinal="view.ordinal"
            :lease="view.lease"
            :alt="altFor(view.ordinal)"
            :style="{ left: `${view.box.x}px`, top: `${view.box.y}px`, width: `${view.box.width}px`, height: `${view.box.height}px` }"
            @ready="onPageReady(view.ordinal)"
          />
        </div>
        <div
          v-else
          ref="scroller"
          class="comic-stage comic-vertical"
          data-testid="comic.scroller"
          @scroll.passive="onVerticalScroll"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
        >
          <div class="comic-vertical-spacer" :style="{ height: `${verticalLayout.totalHeight}px` }">
            <ComicPage
              v-for="view in verticalViews"
              :key="`${view.ordinal}`"
              :ordinal="view.ordinal"
              :lease="view.lease"
              :alt="altFor(view.ordinal)"
              :style="verticalItemStyle(view.top, view.cssWidth, view.cssHeight)"
              @ready="onPageReady(view.ordinal)"
            />
          </div>
        </div>
      </div>

      <header v-if="!initialLoading" class="comic-top" data-testid="comic.top">
        <button type="button" class="comic-button" data-testid="comic.close" :aria-label="words.close" @click="closeReader">
          {{ words.close }}
        </button>
        <p class="comic-pages" data-testid="comic.pageIndicator" aria-live="off">{{ pageText }}</p>
        <button
          type="button"
          class="comic-button"
          data-testid="comic.controls"
          :aria-expanded="controlsOpen"
          :aria-label="controlsOpen ? words.controlsHide : words.controlsShow"
          @click="reader.toggleControls()"
        >
          {{ controlsOpen ? words.controlsHide : words.controlsShow }}
        </button>
      </header>

      <section
        v-if="controlsOpen && !initialLoading"
        class="comic-panel"
        role="region"
        :aria-label="words.controls"
        data-testid="comic.controlsPanel"
      >
        <div class="comic-group" role="group" :aria-label="words.mode">
          <button type="button" class="comic-button" :aria-pressed="mode === 'paged'" data-testid="comic.modePaged" @click="setMode('paged')">
            {{ words.modePaged }}
          </button>
          <button type="button" class="comic-button" :aria-pressed="mode === 'vertical'" data-testid="comic.modeVertical" @click="setMode('vertical')">
            {{ words.modeVertical }}
          </button>
        </div>
        <div class="comic-group" role="group" :aria-label="words.direction">
          <button type="button" class="comic-button" :aria-pressed="direction === 'ltr'" data-testid="comic.directionLtr" @click="setDirection('ltr')">
            {{ words.directionLtr }}
          </button>
          <button type="button" class="comic-button" :aria-pressed="direction === 'rtl'" data-testid="comic.directionRtl" @click="setDirection('rtl')">
            {{ words.directionRtl }}
          </button>
        </div>
        <div class="comic-group" role="group" :aria-label="words.fitPage">
          <button type="button" class="comic-button" :aria-pressed="fit === 'page'" :disabled="mode === 'vertical'" data-testid="comic.fitPage" @click="setFit('page')">
            {{ words.fitPage }}
          </button>
          <button type="button" class="comic-button" :aria-pressed="fit === 'width'" :disabled="mode === 'vertical'" data-testid="comic.fitWidth" @click="setFit('width')">
            {{ words.fitWidth }}
          </button>
          <button type="button" class="comic-button" :disabled="mode === 'vertical'" data-testid="comic.zoomOut" :aria-label="words.zoomOut" @click="zoomOut()">
            −
          </button>
          <span class="comic-zoom" data-testid="comic.zoomLevel" aria-live="off">{{ zoomText }}</span>
          <button type="button" class="comic-button" :disabled="mode === 'vertical'" data-testid="comic.zoomIn" :aria-label="words.zoomIn" @click="zoomIn()">
            +
          </button>
          <button type="button" class="comic-button" :disabled="mode === 'vertical'" data-testid="comic.zoomReset" @click="resetZoom()">
            {{ words.zoomReset }}
          </button>
        </div>
        <div class="comic-group">
          <button type="button" class="comic-button" :disabled="atStart" data-testid="comic.previous" @click="reader.prev()">
            {{ words.previous }}
          </button>
          <button type="button" class="comic-button" :disabled="atEnd" data-testid="comic.next" @click="reader.next()">
            {{ words.next }}
          </button>
          <button type="button" class="comic-button" :disabled="mode === 'vertical'" data-testid="comic.rotate" @click="rotate()">
            ↻
          </button>
          <button v-if="showPairing" type="button" class="comic-button" data-testid="comic.pairing" @click="togglePairing">
            {{ pairingLabel }}
          </button>
        </div>
        <div class="comic-group" role="group" :aria-label="words.jump">
          <button ref="jumpButton" type="button" class="comic-button" :aria-expanded="jumpOpen" data-testid="comic.jump" @click="jumpOpen ? reader.closeJump() : openJumpForm()">
            {{ words.jump }}
          </button>
          <form v-if="jumpOpen" class="comic-jump" data-testid="comic.jumpForm" @submit.prevent="submitJump">
            <label class="comic-jump-label" for="comic-jump-input">{{ words.jumpLabel }}</label>
            <input
              id="comic-jump-input"
              ref="jumpInput"
              v-model="jumpValue"
              class="comic-jump-input"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              :placeholder="words.jumpPlaceholder"
              :aria-invalid="jumpInvalid || undefined"
              data-testid="comic.jumpInput"
            />
            <button type="submit" class="comic-button" data-testid="comic.jumpGo">{{ words.jumpGo }}</button>
            <span v-if="jumpInvalid" class="comic-jump-error" role="alert" data-testid="comic.jumpError">{{ jumpInvalidText }}</span>
          </form>
        </div>
      </section>

      <div v-if="error" class="comic-error" role="alert" data-testid="comic.error" :data-code="error.code">
        <span>{{ errorText }}</span>
        <button type="button" class="comic-button" data-testid="comic.retry" @click="retry">{{ words.retry }}</button>
      </div>

      <div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="comic.announce">{{ announcement }}</div>
    </div>
  </Teleport>
</template>

<style scoped>
.comic-reader {
  position: fixed;
  inset: 0;
  z-index: 35;
  overflow: hidden;
  outline: none;
  background: #111113;
  color: #f5f5f5;
  touch-action: manipulation;
}
.comic-preparing {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: #111113;
  color: #f5f5f5;
  font-size: 0.95rem;
}
.comic-viewport {
  position: absolute;
  inset: 0;
  display: flex;
  box-sizing: border-box;
  padding-top: max(var(--safe-area-top, env(safe-area-inset-top, 0px)), 0px);
  padding-bottom: max(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)), 0px);
  padding-left: max(var(--safe-area-left, env(safe-area-inset-left, 0px)), 0px);
  padding-right: max(var(--safe-area-right, env(safe-area-inset-right, 0px)), 0px);
}
.comic-stage {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}
.comic-vertical {
  overflow-y: auto;
  overflow-x: hidden;
  touch-action: pan-y;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}
.comic-vertical-spacer {
  position: relative;
  width: 100%;
}
.comic-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: calc(var(--safe-area-top, env(safe-area-inset-top, 0px)) + 8px);
  padding-left: calc(var(--safe-area-left, env(safe-area-inset-left, 0px)) + 8px);
  padding-right: calc(var(--safe-area-right, env(safe-area-inset-right, 0px)) + 8px);
  pointer-events: none;
}
.comic-top > * {
  pointer-events: auto;
}
.comic-pages {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: 999px;
  padding: 6px 12px;
  background: rgb(17 17 19 / 0.7);
  font-variant-numeric: tabular-nums;
  font-size: 0.875rem;
}
.comic-panel {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 70vh;
  overflow-y: auto;
  padding: 12px;
  padding-bottom: calc(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)) + 12px);
  padding-left: calc(var(--safe-area-left, env(safe-area-inset-left, 0px)) + 12px);
  padding-right: calc(var(--safe-area-right, env(safe-area-inset-right, 0px)) + 12px);
  background: rgb(17 17 19 / 0.92);
  border-top: 1px solid rgb(255 255 255 / 0.12);
  transition: opacity 160ms ease, transform 160ms ease;
}
.comic-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.comic-button {
  min-width: var(--size-touch, 44px);
  min-height: var(--size-touch, 44px);
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid rgb(255 255 255 / 0.2);
  background: rgb(255 255 255 / 0.08);
  color: inherit;
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}
.comic-button[aria-pressed='true'] {
  background: rgb(255 255 255 / 0.24);
  border-color: rgb(255 255 255 / 0.5);
}
.comic-button:disabled {
  opacity: 0.45;
  cursor: default;
}
.comic-button:focus-visible,
.comic-jump-input:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}
.comic-zoom {
  min-width: 4ch;
  text-align: center;
  font-variant-numeric: tabular-nums;
  font-size: 0.875rem;
}
.comic-jump {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.comic-jump-label {
  font-size: 0.875rem;
}
.comic-jump-input {
  min-height: var(--size-touch, 44px);
  width: 6ch;
  border-radius: 8px;
  border: 1px solid rgb(255 255 255 / 0.3);
  background: rgb(255 255 255 / 0.08);
  color: inherit;
  font: inherit;
  padding: 0 8px;
}
.comic-jump-error {
  flex-basis: 100%;
  color: #ffb4b4;
  font-size: 0.875rem;
}
.comic-error {
  position: absolute;
  left: 50%;
  bottom: calc(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)) + 16px - var(--viewport-pan, 0px));
  transform: translateX(-50%);
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 32px);
  padding: 8px 12px;
  border-radius: 10px;
  background: #3a1717;
  color: #fff;
}
.comic-reduce *,
.comic-reduce *::before,
.comic-reduce *::after {
  transition: none !important;
  animation: none !important;
  scroll-behavior: auto !important;
}
@media (prefers-reduced-motion: reduce) {
  .comic-reader *,
  .comic-reader *::before,
  .comic-reader *::after {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}
</style>
