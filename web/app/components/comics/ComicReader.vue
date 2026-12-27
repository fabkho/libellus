<script setup lang="ts">
// Full-page comic reader surface (U1). A thin Vue binding over reader.ts/surface.ts/render.ts:
// consumes one PageDocument, presents the visible lease(s), and turns keyboard, pointer, touch,
// wheel/scroll and visible controls into navigation/fit/zoom/rotation/jump actions. It owns no
// Book route, store, locale, PWA or panel state. Copy comes by `words` prop (defaults declared in
// words.ts) so I1 can pass localized strings for the message keys listed there.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DocumentOutlineItem, PageDocument, ReadingDirection } from '@libellus/reader-engine/types'
import ComicPage from './ComicPage.vue'
import ComicContents from './ComicContents.vue'
import ComicSearch from './ComicSearch.vue'
import { createComicReader, type ComicReaderOptions } from './reader'
import type { ComicFit, ComicMode, ComicSettled, ComicSpreadMode, ComicSurfaceError } from './surface'
import { errorWords, formatComicWords, resolveComicWords, type ComicReaderWords } from './words'
import { TAP_SLOP_PX, initialSurfaceReady, resolveTap } from './surface'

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
    /** The PDF reader's own room (pure-black OLED by default), independent of the prose reader's theme. */
    theme?: 'black' | 'sepia' | 'light'
    /** Reader.vue's settings.style: printed (the capsule) or classic (bars). */
    chromeStyle?: 'printed' | 'classic'
  }>(),
  { open: true, theme: 'black', chromeStyle: 'printed' },
)

const emit = defineEmits<{
  settled: [event: ComicSettled]
  close: []
  error: [error: ComicSurfaceError]
  themeChange: [theme: 'black' | 'sepia' | 'light']
}>()

const words = computed<ComicReaderWords>(() => resolveComicWords(props.words))
const root = ref<HTMLElement | null>(null)
const viewportEl = ref<HTMLElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const capsuleEl = ref<HTMLElement | null>(null)
const scrubberEl = ref<HTMLElement | null>(null)
const track = ref<HTMLElement | null>(null)
const jumpValue = ref('')
const searchOpen = ref(false)
const contentsOpen = ref(false)
const outline = ref<readonly DocumentOutlineItem[]>([])
let outlineController: AbortController | null = null
let outlineRequested = false
const chrome = ref(false)
const scrubbing = ref(false)
const scrubValue = ref(0)
const scrubDragging = ref(false)
const classicScrub = ref<number | null>(null)
const roomNow = computed<'black' | 'sepia' | 'light'>(() => props.theme ?? 'black')
const themeNow = computed<'dark' | 'sepia' | 'light'>(() => (roomNow.value === 'black' ? 'dark' : roomNow.value))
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
  controlsOpen: props.controlsOpen ?? false,
  onSettled: (event) => {
    announcement.value = announce(event)
    emit('settled', event)
  },
  onError: (safe) => emit('error', safe),
  onClose: () => {
    finishClose()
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

// ------------------------------------------------------------------ room, theme and chrome

let themeBefore: string | undefined
let metaBefore: string[] = []
/** Take over the document's room and status bar while open, exactly as Reader.vue does. */
function takeOverTheme() {
  if (typeof document === 'undefined') return
  const html = document.documentElement
  if (!html.dataset.readerOpen) {
    themeBefore = html.dataset.theme
    metaBefore = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => m.content)
    html.style.overscrollBehavior = 'none'
  }
  html.dataset.readerOpen = '1'
  html.dataset.theme = themeNow.value
  const target = root.value ?? html
  const surface = getComputedStyle(target).getPropertyValue('--color-surface').trim()
  if (surface) for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = surface
}
function giveBackTheme() {
  if (typeof document === 'undefined') return
  const html = document.documentElement
  if (!html.dataset.readerOpen) return
  delete html.dataset.readerOpen
  if (themeBefore) html.dataset.theme = themeBefore
  else delete html.dataset.theme
  html.style.overscrollBehavior = ''
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta, i) => (meta.content = metaBefore[i] ?? meta.content))
}

const controlsSheetOpen = computed({
  get: () => controlsOpen.value,
  set: (open: boolean) => {
    reader.toggleControls(open)
  },
})

const jumpSheetOpen = computed({
  get: () => jumpOpen.value,
  set: (open: boolean) => {
    if (open) reader.openJump()
    else reader.closeJump()
  },
})

function toggleChrome() {
  chrome.value = !chrome.value
  if (!chrome.value) scrubbing.value = false
}
function openControlsSheet() {
  if (searchOpen.value) searchOpen.value = false
  if (contentsOpen.value) contentsOpen.value = false
  if (jumpOpen.value) reader.closeJump()
  reader.toggleControls(true)
}

function openSearch() {
  if (contentsOpen.value) contentsOpen.value = false
  if (jumpOpen.value) reader.closeJump()
  if (controlsOpen.value) reader.toggleControls(false)
  searchOpen.value = true
}

function openContents() {
  if (searchOpen.value) searchOpen.value = false
  if (jumpOpen.value) reader.closeJump()
  if (controlsOpen.value) reader.toggleControls(false)
  contentsOpen.value = true
}

async function loadOutline() {
  if (outlineRequested) return
  outlineRequested = true
  if (typeof props.source.outline !== 'function') return
  const controller = new AbortController()
  outlineController = controller
  try {
    const items = await props.source.outline(controller.signal)
    if (!controller.signal.aborted) outline.value = items
  } catch {
    // Outline is optional: no error UI when unavailable.
  } finally {
    if (outlineController === controller) outlineController = null
  }
}

// The printed style's capsule-grown page scrubber.
const scrubOrdinal = computed(() => (scrubbing.value ? scrubValue.value : currentOrdinal.value))
const scrubFraction = computed(() => (pageCount.value > 1 ? scrubOrdinal.value / (pageCount.value - 1) : 0))
const scrubText = computed(() => formatComicWords(words.value.pageSingle, { page: scrubOrdinal.value + 1, count: pageCount.value }))
const classicOrdinal = computed(() => classicScrub.value ?? currentOrdinal.value)
const classicFraction = computed(() => (pageCount.value > 1 ? classicOrdinal.value / (pageCount.value - 1) : 0))
const classicText = computed(() => formatComicWords(words.value.pageSingle, { page: classicOrdinal.value + 1, count: pageCount.value }))

function openScrubber() {
  scrubValue.value = currentOrdinal.value
  scrubDragging.value = false
  scrubbing.value = true
  void nextTick(() => track.value?.focus({ preventScroll: true }))
}
function closeScrubber() {
  scrubDragging.value = false
  scrubbing.value = false
}
function ordinalAt(clientX: number): number {
  const rect = track.value?.getBoundingClientRect()
  if (!rect || !rect.width || pageCount.value <= 1) return 0
  const f = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  return Math.round(f * (pageCount.value - 1))
}
function onScrubDown(event: PointerEvent) {
  try {
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  } catch {
    // A scripted pointer: the moves still arrive.
  }
  scrubDragging.value = true
  scrubValue.value = ordinalAt(event.clientX)
}
function onScrubMove(event: PointerEvent) {
  if (!scrubDragging.value) return
  scrubValue.value = ordinalAt(event.clientX)
}
function onScrubUp() {
  if (!scrubDragging.value) return
  scrubDragging.value = false
  reader.jumpTo(scrubValue.value)
}
function onScrubKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
  const big = event.key === 'PageUp' ? 10 : event.key === 'PageDown' ? -10 : 0
  if (!step && !big) return
  event.preventDefault()
  const next = Math.min(pageCount.value - 1, Math.max(0, scrubValue.value + (step || big)))
  scrubValue.value = next
  reader.jumpTo(next)
}
function onClassicScrubInput(event: Event) {
  classicScrub.value = Math.min(pageCount.value - 1, Math.max(0, Number((event.target as HTMLInputElement).value) - 1))
}
function onClassicScrubChange(event: Event) {
  const ordinal = Math.min(pageCount.value - 1, Math.max(0, Number((event.target as HTMLInputElement).value) - 1))
  classicScrub.value = null
  reader.jumpTo(ordinal)
}

function finishClose() {
  modalOpen.value = false
  chrome.value = false
  scrubbing.value = false
  giveBackTheme()
  emit('close')
}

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
    const result = resolveTap({
      x: point.x,
      y: point.y,
      width: point.width,
      height: point.height,
      direction: direction.value,
      mode: mode.value,
      zoomed: zoomed.value,
    })
    if (result.action === 'toggleControls') toggleChrome()
    else if (result.action === 'next') reader.next()
    else if (result.action === 'prev') reader.prev()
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
  if (event.key === 'Escape') {
    // Search and Contents own Escape first; never fall through to closing the reader.
    if (searchOpen.value || contentsOpen.value) return
    if (!controlsOpen.value && !jumpOpen.value) {
      if (scrubbing.value) {
        event.preventDefault()
        closeScrubber()
        return
      }
      if (chrome.value) {
        event.preventDefault()
        chrome.value = false
        return
      }
    }
  }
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
async function openJumpForm() {
  if (searchOpen.value) searchOpen.value = false
  if (contentsOpen.value) contentsOpen.value = false
  if (controlsOpen.value) {
    reader.toggleControls(false)
    await nextTick()
  }
  jumpValue.value = ''
  reader.openJump()
}
function goContentsPage(page: number) {
  contentsOpen.value = false
  if (page >= 0 && page < pageCount.value) reader.jumpTo(page)
}
function goSearchPage(page: number) {
  searchOpen.value = false
  if (page >= 0 && page < pageCount.value) reader.jumpTo(page)
}
function retry() {
  void reader.refresh()
}
function closeReader() {
  modalOpen.value = false
  chrome.value = false
  scrubbing.value = false
  searchOpen.value = false
  contentsOpen.value = false
  outlineController?.abort()
  giveBackTheme()
  void reader.close()
}

watch(controlsOpen, (open) => {
  if (open) void nextTick(() => measureViewport())
})
watch(
  () => props.theme,
  async () => {
    await nextTick()
    if (modalOpen.value) takeOverTheme()
  },
)
watch(
  () => props.open,
  (open) => {
    modalOpen.value = open
    if (!open) {
      chrome.value = false
      scrubbing.value = false
      searchOpen.value = false
      contentsOpen.value = false
      outlineController?.abort()
      giveBackTheme()
      void reader.stop()
    }
  },
)
watch(searchOpen, async (isOpen) => {
  if (isOpen || !modalOpen.value) return
  await nextTick()
  if (!modalOpen.value) return
  const trigger = root.value?.querySelector<HTMLElement>('[data-testid="comic.search"]')
  ;(trigger ?? root.value)?.focus({ preventScroll: true })
})
watch(jumpOpen, async (isOpen) => {
  if (isOpen || !modalOpen.value) return
  await nextTick()
  if (modalOpen.value) root.value?.focus({ preventScroll: true })
})
watch(chrome, async (isOpen) => {
  if (isOpen || !modalOpen.value) return
  await nextTick()
  if (modalOpen.value) root.value?.focus({ preventScroll: true })
})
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
  await nextTick()
  if (modalOpen.value) takeOverTheme()
  await reader.start()
  void loadOutline()
  await nextTick()
  measureViewport()
  await applyScrollTarget()
})

onBeforeUnmount(() => {
  if (scrollTimer) clearTimeout(scrollTimer)
  outlineController?.abort()
  window.removeEventListener('resize', onWindowResize)
  motionQuery?.removeEventListener?.('change', onMotionChange)
  resizeObserver?.disconnect()
  giveBackTheme()
  void reader.stop()
})

// The modal layer (which itself registers useBackDismiss) gives the reader the app's inert
// background, focus trap/restore and system Back; Back and Escape close the topmost control
// (search, contents, jump, controls panel), the chrome, then the reader.
useBackDismiss(scrubbing, () => closeScrubber())
useBackDismiss(chrome, () => {
  scrubbing.value = false
  chrome.value = false
})
useModalLayer(modalOpen, {
  elements: () => [root.value],
  initialFocus: () => root.value,
  close: () => {
    if (searchOpen.value) searchOpen.value = false
    else if (contentsOpen.value) contentsOpen.value = false
    else if (jumpOpen.value) reader.closeJump()
    else if (controlsOpen.value) reader.toggleControls(false)
    else if (chrome.value) {
      chrome.value = false
      scrubbing.value = false
    } else closeReader()
  },
})

const modeModel = computed({
  get: () => mode.value,
  set: (value: ComicMode) => void reader.setMode(value),
})
const fitModel = computed({
  get: () => fit.value,
  set: (value: ComicFit) => void reader.setFit(value),
})
const directionModel = computed({
  get: () => direction.value,
  set: (value: ReadingDirection) => void reader.setDirection(value),
})
const modeOptions = computed(() => [
  { value: 'paged' as ComicMode, label: words.value.modePaged, testid: 'comic.modePaged' },
  { value: 'vertical' as ComicMode, label: words.value.modeVertical, testid: 'comic.modeVertical' },
])
const fitOptions = computed(() => [
  { value: 'page' as ComicFit, label: words.value.fitPage, testid: 'comic.fitPage' },
  { value: 'width' as ComicFit, label: words.value.fitWidth, testid: 'comic.fitWidth' },
])
const directionOptions = computed(() => [
  { value: 'ltr' as ReadingDirection, label: words.value.directionLtr, testid: 'comic.directionLtr' },
  { value: 'rtl' as ReadingDirection, label: words.value.directionRtl, testid: 'comic.directionRtl' },
])
const roomOptions = computed(() => [
  { value: 'black' as const, label: words.value.roomBlack, testid: 'comic.room.black' },
  { value: 'sepia' as const, label: words.value.roomSepia, testid: 'comic.room.sepia' },
  { value: 'light' as const, label: words.value.roomLight, testid: 'comic.room.light' },
])
</script>

<template>
  <Teleport to="body">
    <div
      ref="root"
      class="comic-reader fixed inset-0 z-35 overflow-hidden bg-surface text-ink outline-none"
      :class="{ 'comic-reduce': reducedMotion }"
      :data-room="roomNow"
      :data-theme="themeNow"
      :data-style="chromeStyle"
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
      <div role="group" :aria-label="dialogLabel" data-testid="comic.assist">
        <button type="button" class="assist" :aria-expanded="chrome || undefined" data-testid="comic.assist.controls" @click="toggleChrome">
          {{ words.controlsShow }}
        </button>
        <button type="button" class="assist" data-testid="comic.assist.previous" @click="reader.prev()">{{ words.previous }}</button>
        <button type="button" class="assist" data-testid="comic.assist.next" @click="reader.next()">{{ words.next }}</button>
      </div>

      <div v-if="initialLoading" class="comic-preparing" role="status" aria-busy="true" data-testid="comic.preparing">
        <UiSpinner :size="24" />
        <span>{{ words.preparing }}</span>
      </div>

      <p class="sr-only" data-testid="comic.pageIndicator" aria-live="off">{{ pageText }}</p>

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

      <p v-if="chromeStyle !== 'classic' && !initialLoading" class="comic-folio" aria-hidden="true" data-testid="comic.folio">{{ currentOrdinal + 1 }}</p>

      <!-- Printed style: the room alone and a folio; a tap in the middle floats the glass capsule. -->
      <template v-if="chromeStyle !== 'classic'">
        <Transition name="capsule">
          <div
            v-if="chrome && !initialLoading && !searchOpen"
            class="capsule-wrap pointer-events-none fixed inset-x-0 z-30 flex flex-col items-center gap-sm"
            data-testid="comic.capsule"
          >
            <p
              v-if="scrubbing"
              class="glass edge figures pointer-events-none flex min-h-(--size-button-sm) items-center rounded-pill px-md text-caption text-ink shadow-float"
              aria-live="polite"
              data-testid="comic.scrubLabel"
            >
              {{ scrubText }}
            </p>
            <nav
              ref="capsuleEl"
              class="capsule pointer-events-auto glass edge flex h-(--size-tab-bar) items-center gap-xxs rounded-pill px-xs shadow-float"
              :class="scrubbing && 'invisible'"
              data-testid="comic.capsuleNav"
            >
              <UiRoundButton icon="back" :label="words.back" data-testid="comic.close" @click="closeReader" />
              <button
                type="button"
                class="comic-where figures min-h-(--size-touch) px-sm text-caption text-ink-muted"
                :aria-label="words.pageSlider"
                data-testid="comic.where"
                @click="openScrubber"
              >
                {{ pageText }}
              </button>
              <UiRoundButton icon="search" :label="words.search" data-testid="comic.search" @click="openSearch" />
              <UiRoundButton icon="contents" :label="words.contents" data-testid="comic.contents" @click="openContents" />
              <UiRoundButton :label="words.controls" data-testid="comic.controls" @click="openControlsSheet">
                <span class="book-title text-body-large">A<span class="text-caption">a</span></span>
              </UiRoundButton>
            </nav>

            <section
              v-if="scrubbing"
              ref="scrubberEl"
              class="scrubber pointer-events-auto glass edge absolute bottom-0 flex h-(--size-tab-bar) items-center gap-xs rounded-pill px-xs shadow-float"
              role="group"
              :aria-label="words.pageSlider"
              data-testid="comic.scrubber"
            >
              <div
                ref="track"
                class="track relative h-(--size-touch) min-w-0 flex-1 cursor-pointer"
                role="slider"
                tabindex="0"
                :aria-valuemin="1"
                :aria-valuemax="pageCount"
                :aria-valuenow="scrubOrdinal + 1"
                :aria-valuetext="scrubText"
                :aria-label="words.pageSlider"
                data-testid="comic.scrubTrack"
                :style="{ '--f': scrubFraction }"
                @pointerdown="onScrubDown"
                @pointermove="onScrubMove"
                @pointerup="onScrubUp"
                @pointercancel="onScrubUp"
                @keydown="onScrubKey"
              >
                <span class="rule absolute inset-x-0 top-1/2 rounded-pill bg-hairline-strong" aria-hidden="true">
                  <span class="fill absolute inset-y-0 left-0 rounded-pill bg-accent" />
                </span>
                <span class="thumb absolute top-1/2 rounded-pill bg-accent" :class="scrubDragging && 'on'" aria-hidden="true" />
              </div>
              <UiRoundButton icon="check" :label="words.scrubDone" data-testid="comic.scrubDone" @click="closeScrubber" />
            </section>
          </div>
        </Transition>
      </template>

      <!-- Classic style: round buttons over a top fade, a glass bottom bar with the page line and Aa. -->
      <template v-else>
        <Transition name="top">
          <header v-if="chrome && !initialLoading" class="pointer-events-none fixed inset-x-0 top-0 z-10" data-testid="comic.top">
            <div class="top-fade absolute inset-x-0 top-0" aria-hidden="true" />
            <div class="bar-top safe-x relative mx-auto max-w-(--size-max-content)">
              <div class="flex h-(--size-touch) items-center gap-xs px-inset">
                <UiRoundButton class="pointer-events-auto" icon="back" :label="words.back" data-testid="comic.close" @click="closeReader" />
                <span class="w-(--size-touch) shrink-0" aria-hidden="true" />
                <p class="book-title min-w-0 flex-1 truncate text-center text-callout">{{ dialogLabel }}</p>
                <UiRoundButton class="pointer-events-auto" icon="search" :label="words.search" data-testid="comic.search" @click="openSearch" />
                <UiRoundButton class="pointer-events-auto" icon="contents" :label="words.contents" data-testid="comic.contents" @click="openContents" />
              </div>
            </div>
          </header>
        </Transition>

        <Transition name="bottom">
          <footer
            v-if="chrome && !initialLoading"
            class="glass safe-bottom fixed inset-x-0 screen-bottom z-10 border-t-(length:--stroke-hairline) border-hairline"
            :class="searchOpen && 'invisible'"
            data-testid="comic.bottom"
          >
            <div class="mx-auto max-w-(--size-max-content) px-ml pb-xs">
              <div class="scrub relative h-(--size-touch) w-full" :style="{ '--f': classicFraction }">
                <span class="track pointer-events-none absolute inset-x-0 top-1/2 rounded-pill bg-hairline-strong" aria-hidden="true">
                  <span class="fill absolute inset-y-0 left-0 rounded-pill bg-accent" />
                </span>
                <span class="thumb pointer-events-none absolute top-1/2 rounded-pill bg-accent" :class="classicScrub !== null && 'on'" aria-hidden="true" />
                <input
                  type="range"
                  class="absolute inset-0 size-full cursor-pointer opacity-0"
                  :min="1"
                  :max="pageCount"
                  :value="classicOrdinal + 1"
                  :aria-valuetext="classicText"
                  :aria-label="words.pageSlider"
                  data-testid="comic.scrub"
                  @input="onClassicScrubInput"
                  @change="onClassicScrubChange"
                />
              </div>
              <div class="flex items-center gap-sm">
                <div class="min-w-0 flex-1 text-left">
                  <span class="block truncate text-caption text-ink">{{ dialogLabel }}</span>
                  <span class="figures block truncate text-meta text-ink-faint">{{ pageText }}</span>
                </div>
                <UiRoundButton :label="words.controls" data-testid="comic.controls" @click="openControlsSheet">
                  <span class="book-title text-body-large">A<span class="text-caption">a</span></span>
                </UiRoundButton>
              </div>
            </div>
          </footer>
        </Transition>
      </template>

      <UiSheet v-model:open="controlsSheetOpen" :title="words.controls" testid="comic.controlsPanel">
        <UiSegmented v-model="modeModel" class="mb-md" :options="modeOptions" :label="words.mode" testid="comic.mode">
          <template #option="{ option }">
            <UiIcon :name="option.value === 'paged' ? 'read' : 'ebook'" :size="18" />{{ option.label }}
          </template>
        </UiSegmented>

        <UiSegmented v-model="fitModel" class="mt-md" :options="fitOptions" :label="words.fitPage" :disabled="mode === 'vertical'" testid="comic.fit">
          <template #option="{ option }">{{ option.label }}</template>
        </UiSegmented>

        <UiSegmented v-model="directionModel" class="mt-md" :options="directionOptions" :label="words.direction" testid="comic.direction" />

        <UiRowGroup class="mt-md">
          <UiRow :label="words.zoomLabel" data-testid="comic.zoomLevelRow">
            <div class="flex items-center gap-xs">
              <UiButton
                tone="quiet"
                size="sm"
                :aria-label="words.zoomOut"
                :disabled="mode === 'vertical'"
                data-testid="comic.zoomOut"
                @click="zoomOut()"
              >
                <UiIcon name="minus" :size="16" />
              </UiButton>
              <span class="figures min-w-10 text-center text-caption text-ink-muted" data-testid="comic.zoomLevel" aria-live="off">{{ zoomText }}</span>
              <UiButton
                tone="quiet"
                size="sm"
                :aria-label="words.zoomIn"
                :disabled="mode === 'vertical'"
                data-testid="comic.zoomIn"
                @click="zoomIn()"
              >
                <UiIcon name="plus" :size="16" />
              </UiButton>
            </div>
          </UiRow>
          <UiRow as="button" :label="words.zoomReset" :disabled="mode === 'vertical'" data-testid="comic.zoomReset" @click="resetZoom()" />
          <UiRow as="button" :label="words.rotate" :disabled="mode === 'vertical'" data-testid="comic.rotate" @click="rotate()">
            <UiIcon name="repeat" :size="16" class="text-ink-faint" />
          </UiRow>
          <UiRow v-if="showPairing" as="button" :label="words.pairing" data-testid="comic.pairing" @click="togglePairing">
            <span class="truncate text-caption text-ink-muted">{{ pairingLabel }}</span>
          </UiRow>
          <UiRow as="button" :label="words.previous" :disabled="atStart" data-testid="comic.previous" @click="reader.prev()">
            <UiIcon name="back" :size="16" class="text-ink-faint" />
          </UiRow>
          <UiRow as="button" :label="words.next" :disabled="atEnd" data-testid="comic.next" @click="reader.next()">
            <UiIcon name="arrow" :size="16" class="text-ink-faint" />
          </UiRow>
        </UiRowGroup>

        <UiRowGroup class="mt-md">
          <UiRow
            as="button"
            :label="words.jump"
            data-testid="comic.jump"
            @click="openJumpForm"
          >
            <UiIcon name="arrow" :size="16" class="text-ink-faint" />
          </UiRow>
        </UiRowGroup>

        <div class="mt-md grid grid-cols-3 gap-ms" role="radiogroup" :aria-label="words.room" data-testid="comic.room">
          <button
            v-for="room in roomOptions"
            :key="room.value"
            type="button"
            role="radio"
            :aria-checked="roomNow === room.value"
            class="room-swatch flex h-(--size-query) flex-col items-center justify-center gap-xxs rounded-md bg-surface text-ink edge"
            :class="roomNow === room.value && 'on'"
            :data-room="room.value"
            :data-theme="room.value === 'black' ? 'dark' : room.value"
            :data-testid="room.testid"
            @click="emit('themeChange', room.value)"
          >
            <span class="book-title text-callout" aria-hidden="true">Aa</span>
            <span class="text-meta text-ink-muted">{{ room.label }}</span>
          </button>
        </div>

      </UiSheet>

      <UiSheet v-model:open="jumpSheetOpen" :title="words.jump" testid="comic.jumpSheet">
        <form class="flex flex-col gap-sm pt-xs" data-testid="comic.jumpForm" @submit.prevent="submitJump">
          <UiField
            id="comic-jump-input"
            v-model="jumpValue"
            :label="words.jumpLabel"
            :placeholder="words.jumpPlaceholder"
            inputmode="numeric"
            autocomplete="off"
            :error="jumpInvalid ? jumpInvalidText : null"
            error-testid="comic.jumpError"
            data-testid="comic.jumpInput"
          />
          <UiButton type="submit" tone="primary" size="md" block data-testid="comic.jumpGo">{{ words.jumpGo }}</UiButton>
        </form>
      </UiSheet>

      <ComicContents
        v-model:open="contentsOpen"
        :outline="outline"
        :title="dialogLabel"
        :current-page="currentOrdinal"
        :page-count="pageCount"
        :words="words"
        @jump="goContentsPage"
      />

      <ComicSearch
        v-model:open="searchOpen"
        :source="source"
        :current-page="currentOrdinal"
        :outline="outline"
        :words="words"
        @go="goSearchPage"
      />

      <div v-if="error" class="comic-error edge flex items-center gap-sm rounded-md px-md py-sm text-caption text-ink shadow-float" role="alert" data-testid="comic.error" :data-code="error.code">
        <span class="min-w-0">{{ errorText }}</span>
        <UiButton tone="secondary" size="sm" data-testid="comic.retry" @click="retry">{{ words.retry }}</UiButton>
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
  background: var(--color-surface);
  color: var(--color-ink);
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
  gap: var(--spacing-ms);
  background: var(--color-surface);
  color: var(--color-ink);
  font-size: var(--text-body);
  line-height: var(--text-body--line-height);
}
.comic-viewport {
  position: absolute;
  inset: 0;
  display: flex;
  box-sizing: border-box;
  padding-top: calc(var(--safe-area-top, env(safe-area-inset-top, 0px)) + var(--spacing-ms));
  padding-bottom: calc(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)) + var(--spacing-xxl));
  padding-left: calc(var(--safe-area-left, env(safe-area-inset-left, 0px)) + var(--spacing-ms));
  padding-right: calc(var(--safe-area-right, env(safe-area-inset-right, 0px)) + var(--spacing-ms));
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
.comic-folio {
  position: absolute;
  right: 0;
  bottom: calc(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)) + var(--spacing-md) - var(--viewport-pan, 0px));
  left: 0;
  z-index: 1;
  pointer-events: none;
  text-align: center;
  font-family: var(--font-mono);
  font-size: var(--text-meta);
  line-height: var(--text-meta--line-height);
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-faint);
}
/* The assistive buttons (turn the page, show the chrome): out of sight, a pill while focused. */
.assist {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.assist:focus-visible {
  top: calc(var(--bar-top) + var(--spacing-sm));
  left: 50%;
  z-index: 40;
  width: auto;
  height: auto;
  min-height: var(--size-touch, 44px);
  padding: 0 var(--spacing-md);
  overflow: visible;
  border-radius: var(--radius-pill);
  background: var(--color-surface-raised);
  box-shadow: var(--shadow-float);
  clip-path: none;
  color: var(--color-ink);
  outline: var(--stroke-focus) solid var(--color-accent);
  transform: translateX(-50%);
}
.comic-where {
  min-height: var(--size-touch, 44px);
}
.capsule-wrap {
  bottom: calc(var(--float-bottom) - var(--viewport-pan, 0px));
}
.capsule {
  touch-action: none;
}
.scrubber {
  left: var(--spacing-ms);
  right: var(--spacing-ms);
  max-width: calc(var(--size-max-content) - 2 * var(--spacing-ms));
  margin-inline: auto;
}
.track {
  touch-action: none;
}
.track .rule {
  height: var(--stroke-focus);
  transform: translateY(-50%);
}
.track .fill {
  width: calc(var(--f) * 100%);
}
.track .thumb {
  left: calc(var(--f) * 100%);
  width: var(--spacing-md);
  height: var(--spacing-md);
  transform: translate(-50%, -50%);
  box-shadow: 0 0 var(--spacing-sm) color-mix(in srgb, var(--color-accent) 45%, transparent);
  transition: transform var(--duration-quick) var(--ease-standard);
}
.track .thumb.on {
  transform: translate(-50%, -50%) scale(1.3);
}
.track:focus-visible {
  outline: none;
}
.track:focus-visible .thumb {
  outline: var(--stroke-focus) solid var(--color-accent);
  outline-offset: var(--spacing-xxs);
}
.scrub .track {
  height: var(--stroke-focus);
  transform: translateY(-50%);
}
.scrub .fill {
  width: calc(var(--f) * 100%);
}
.scrub .thumb {
  left: calc(var(--f) * 100%);
  width: var(--spacing-md);
  height: var(--spacing-md);
  transform: translate(-50%, -50%);
  box-shadow: 0 0 var(--spacing-sm) color-mix(in srgb, var(--color-accent) 45%, transparent);
  transition: transform var(--duration-quick) var(--ease-standard);
}
.scrub .thumb.on {
  transform: translate(-50%, -50%) scale(1.3);
}
.capsule-enter-active {
  transition:
    opacity var(--duration-standard) var(--ease-standard),
    transform var(--duration-standard) var(--ease-standard);
}
.capsule-leave-active {
  transition:
    opacity var(--duration-exit) var(--ease-exit),
    transform var(--duration-exit) var(--ease-exit);
}
.capsule-enter-from,
.capsule-leave-to {
  opacity: 0;
  transform: translateY(var(--spacing-md));
}
.top-fade {
  height: calc(var(--bar-top) + var(--size-touch) + var(--spacing-lg));
  background: linear-gradient(
    to bottom,
    var(--color-surface) calc(var(--bar-top) + var(--size-touch) / 2),
    color-mix(in srgb, var(--color-surface) 88%, transparent) calc(var(--bar-top) + var(--size-touch)),
    transparent
  );
}
.top-enter-active,
.bottom-enter-active {
  transition:
    opacity var(--duration-standard) var(--ease-standard),
    transform var(--duration-standard) var(--ease-standard);
}
.top-leave-active,
.bottom-leave-active {
  transition:
    opacity var(--duration-exit) var(--ease-exit),
    transform var(--duration-exit) var(--ease-exit);
}
.top-enter-from,
.top-leave-to {
  opacity: 0;
  transform: translateY(calc(-1 * var(--spacing-sm)));
}
.bottom-enter-from,
.bottom-leave-to {
  opacity: 0;
  transform: translateY(var(--spacing-sm));
}
.comic-error {
  position: absolute;
  bottom: calc(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)) + var(--spacing-md) - var(--viewport-pan, 0px));
  left: 50%;
  z-index: 3;
  max-width: calc(100vw - 2 * var(--spacing-md));
  background: color-mix(in srgb, var(--color-surface-sheet) 86%, var(--color-error-soft));
  color: var(--color-ink);
  transform: translateX(-50%);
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
.comic-reader[data-room='black'] {
  --color-surface: #000;
}
.room-swatch {
  transition: box-shadow var(--duration-quick) var(--ease-standard);
}
.room-swatch.on {
  box-shadow: inset 0 0 0 var(--stroke-focus) var(--color-accent);
}
.room-swatch[data-room='black'] {
  --color-surface: #000;
  background: #000;
}
</style>
