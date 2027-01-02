<script setup lang="ts">
// The Book sheet owns the moving panel, header and Cover light. The shared body owns the untransformed landing box and the content below it. Only a measured shelf activation supplies the live volume and coordinated motion.  Props `request: BookOpen` and `open: boolean`; emits `update:open(false)`, `afterLea
// ve` and `replaceKey(key)`. The sheet owns the base `UiSheet` presentation (standard fixed header, close ✕, `+` Add to collection and `⋯` Options from the body's exposed commands), the layer address (`layerHref=request.href`, validated by the base history owner), and keeps the request/body until the sheet h
// as fully left. It mounts closed and opens after mount (`useOpenOnMount`), so the lazy component never misses the layer/focus watchers. The body is keyed by the request id: an edition change replaces the address of the same request without remounting the body; a different Book gets a fresh request and body.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { BookDetailHost } from '~/composables/useBookDetailContent'
import { useBookSheetCompact } from '~/composables/useBookSheetCompact'
import { useBookStore } from '~/stores/book'
import { useLibraryStore } from '~/stores/library'
import { useSearchStore } from '~/stores/search'
import { useGenresStore } from '~/stores/genres'
import { useBookSheetScrollReset } from '~/composables/useBookSheetScroll'
import { useBookSheetReturnSpring } from '~/composables/useBookSheetReturnSpring'
import { useOpenOnMount } from '~/composables/useOpenOnMount'
import { useShelfBookFlight, usesShelfFlightMotion, type ShelfVolumeData } from '~/composables/useShelfBookFlight'
import { useBookDetail } from '~/composables/useBookDetail'
import { useBookSheetCoverMotion } from '~/composables/useBookSheetCoverMotion'
import { liveBookPagerKeys } from '~/composables/useBookPagerSource'
import { useBookSheetPager } from '~/composables/useBookSheetPager'
import BookSheetPeek from '~/components/book/SheetPeek.vue'
import { mergePagerKeys, pagerIndex, pagerNeighbour, pagerPrefetchKeys } from '~/utils/bookSheetPager'
import { coverPrefetch } from '~/utils/coverRef'
import { preloadImage } from '~/utils/preload'
import { abortBookFlightOnNavigation, type BookOpen } from '~/utils/bookSheet'
import { sheetPoolOf, type BookSheetLight } from '~/utils/bookSheetCompact'
import { layerFlightZ, layerSurfaceZ } from '~/utils/readerLayer'
import { bookNotesBasePath, rememberBookNotesReturn, trimBookNotesPath } from '~/utils/bookNotesReturn'
import { bookSheetOriginContext } from '~/utils/bookSheetCloseTarget'

const props = defineProps<{
  request: BookOpen
  open: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  afterLeave: []
  replaceKey: [key: string]
  paginate: [key: string, keys: string[]]
  tabHost: [panel: HTMLElement | null]
}>()

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const bookDetail = useBookDetail()
const searchStore = useSearchStore()

/** The request the body shows; kept through the leave, cleared only after the leave settles. */
const current = shallowRef<BookOpen>(props.request)

/** The route context the sheet belongs to; a foreign history traversal moves the address bar before the router catches up. */
function currentPageContext(): string {
  const routeFull = route.fullPath
  if (typeof window === 'undefined') return routeFull
  const normalize = (value: string) => {
    try {
      const url = new URL(value, window.location.origin)
      const path = url.pathname === '/' ? '/' : url.pathname.replace(/\/+$/, '')
      return `${path}${url.search}${url.hash}`
    } catch {
      return value
    }
  }
  const shown = `${window.location.pathname}${window.location.search}${window.location.hash}`
  if (normalize(shown) === normalize(routeFull)) return routeFull
  const state = window.history.state as { uiLayer?: unknown } | null
  const onLayerEntry = typeof state?.uiLayer === 'number' && state.uiLayer >= 1
  const href = current.value?.href
  if (onLayerEntry && href && normalize(shown) === normalize(href)) return routeFull
  return shown
}
const sheetOriginContext = () =>
  bookSheetOriginContext(currentPageContext(), searchStore.isOpen, searchStore)
const title = ref<string | null>(null)
let shownId = props.request.id
watch(
  () => props.request,
  (next) => {
    current.value = next
    if (next.id !== shownId) {
      shownId = next.id
      title.value = null
    }
  },
  { flush: 'sync' },
)

const sheetOpen = useOpenOnMount(
  () => props.open,
  () => emit('update:open', false),
)

// A lazy sheet that mounts already closing (closed before its first tick) has no leave transition to end.
let everOpened = props.open
watch(
  () => props.open,
  (value) => {
    if (value) everOpened = true
  },
)
onMounted(async () => {
  await nextTick()
  if (!everOpened) emit('afterLeave')
})

type SheetBodyHost = {
  bookId?: string | null
  volumeData?: ShelfVolumeData | null
  comicOpening?: boolean
} & BookDetailHost

const body = useTemplateRef<SheetBodyHost>('body')
const panelEl = ref<HTMLElement | null>(null)
const prevPeekEl = ref<HTMLElement | null>(null)
const nextPeekEl = ref<HTMLElement | null>(null)
const prevBeyondPeekEl = ref<HTMLElement | null>(null)
const nextBeyondPeekEl = ref<HTMLElement | null>(null)
const bodyEl = ref<HTMLElement | null>(null)
const headerEl = ref<HTMLElement | null>(null)
const coverLight = ref<BookSheetLight | null>(null)
const depth = useModalDepth()
const ownDepth = ref(depth.value + 1)
/** Ordered pager keys: the list snapshot at open, plus any keys the still-mounted source loaded since. */
const pagerKeys = computed(() => {
  const pager = current.value?.pager
  if (!pager) return []
  return mergePagerKeys(pager.keys, liveBookPagerKeys(pager.listId))
})
const pagerIndexNow = computed(() => pagerIndex(pagerKeys.value, current.value?.key))
const prevKey = computed(() => pagerNeighbour(pagerKeys.value, pagerIndexNow.value, 'prev'))
const nextKey = computed(() => pagerNeighbour(pagerKeys.value, pagerIndexNow.value, 'next'))
const prevBeyondKey = computed(() => pagerNeighbour(pagerKeys.value, pagerIndexNow.value - 1, 'prev'))
const nextBeyondKey = computed(() => pagerNeighbour(pagerKeys.value, pagerIndexNow.value + 1, 'next'))
const hasPager = computed(() => pagerKeys.value.length > 1 && pagerIndexNow.value >= 0)
const pagerVisible = computed(() => Boolean(prevKey.value || nextKey.value))
const pagerRootStyle = computed(() => ({
  zIndex: `${layerSurfaceZ(Math.max(0, ownDepth.value - 1)) - 1}`,
}))
/** The sheet's bottom fade, lifted out of the scrolling body to stay still over the pager and its peeks. */
const bottomFadeStyle = computed(() => ({
  zIndex: `${layerSurfaceZ(Math.max(0, ownDepth.value - 1)) + 1}`,
}))
function applyPanelPager(panel: HTMLElement | null): void {
  panel?.toggleAttribute('data-book-pager', hasPager.value)
}
watch([panelEl, hasPager], ([panel]) => applyPanelPager(panel))

/**
 * The measured shelf flight (M2): conditional enter/leave hooks on the base
 * sheet, the live 3D volume switch in the body hero, and a 2D short fade for
 * every fallback. Ordinary 2D origins keep the base sheet's own rise/leave.
 */
const shelfMotion = computed(() => !current.value?.restore && usesShelfFlightMotion(current.value))
const {
  volume: volumeHero,
  enter: onSheetEnter,
  leave: onSheetLeave,
  setFace: onVolumeFace,
  abort: abortFlight,
  settle: settleFlight,
  dispose: disposeFlight,
} = useShelfBookFlight({
  request: () => current.value,
  open: () => sheetOpen.value,
  bookId: () => body.value?.bookId ?? null,
  volumeData: () => body.value?.volumeData ?? null,
  heroAnchor: () => bodyEl.value?.querySelector<HTMLElement>('[data-testid="book.sheet.heroAnchor"]') ?? null,
  heroCover: () => bodyEl.value?.querySelector<HTMLElement>('[data-testid="book.cover"]') ?? null,
  liveVolume: () => bodyEl.value?.querySelector<HTMLElement>('[data-testid="book.cover"] [data-testid="book.volume"]') ?? null,
  flightZ: () => layerFlightZ(Math.max(0, ownDepth.value - 1)),
})
watch(
  () => current.value?.key,
  (key, before) => {
    if (key && before && key !== before) {
      if (pager.settling.value) pager.cancel()
      abortFlight('edition-changed')
      abortCoverFlight('edition-changed')
    }
  },
)
useBookSheetScrollReset({
  id: () => current.value?.id,
  root: () => bodyEl.value,
  onTargetChanged: () => abortFlight('target-changed'),
  scroll: () => current.value?.restore?.scroll,
})
/** A real router navigation aborts the flight before the base sheet's route close takes its 2D fade. */
const stopNavigationAbort = abortBookFlightOnNavigation(useRouter(), abortFlight)
const session = useSessionStore()
watch(
  () => session.member?.id ?? null,
  (id, before) => {
    if (id !== before) {
      abortFlight('logout')
      abortCoverFlight('logout')
    }
  },
  { flush: 'sync' },
)
function rememberNotesLink(event: MouseEvent) {
  if (!current.value || !bodyEl.value) return
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const target = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
  if (!target || target.hasAttribute('download') || (target.target && target.target !== '_self')) return
  const raw = target.getAttribute('href')
  if (!raw) return
  try {
    const resolved = router.resolve(raw)
    const base = bookNotesBasePath(resolved.path)
    if (!base) return
    rememberBookNotesReturn({
      memberId: session.member?.id ?? null,
      notesPath: trimBookNotesPath(resolved.fullPath),
      notesBasePath: base,
      originFullPath: trimBookNotesPath(route.fullPath),
      href: current.value.href,
      key: current.value.key,
      withMember: current.value.withMember,
      origin: current.value.origin,
      trigger: current.value.trigger ?? null,
      pager: current.value.pager,
      scroll: bodyEl.value.scrollTop,
      aboutExpanded: Boolean(body.value?.aboutExpanded),
    })
  } catch {
    return
  }
}
/** A layer above this Book host (a child sheet, confirm or reader) still shown: edition change waits only for these. */
const layersAbove = computed(() => depth.value > ownDepth.value)
watch([panelEl, layersAbove], ([panel, covered]) => emit('tabHost', covered ? null : panel), { flush: 'post' })
onBeforeUnmount(() => emit('tabHost', null))

/** The fade paints with the settled open surface only: not over an entering clip, a cover-flight leave or the scrim/origin. */
const panelMoving = ref(true)
let panelMovingObserver: MutationObserver | null = null
watch(panelEl, (panel) => {
  panelMovingObserver?.disconnect()
  panelMovingObserver = null
  panelMoving.value = true
  if (!panel) return
  if (typeof MutationObserver === 'function') {
    panelMovingObserver = new MutationObserver(() => {
      panelMoving.value = panel.hasAttribute('data-moving')
    })
    panelMovingObserver.observe(panel, { attributes: true, attributeFilter: ['data-moving'] })
  }
  void nextTick(() => {
    panelMoving.value = panel.hasAttribute('data-moving')
  })
}, { flush: 'post' })
const bottomFadeVisible = computed(() => Boolean(sheetOpen.value && panelEl.value && !layersAbove.value && !panelMoving.value))

/**
 * The 2D cover-origin morph and growth for ordinary list taps (the owner’s 3D
 * shelf keeps its measured flight above; Notes restore skips both).
 */
const {
  enter: onCoverEnter,
  leave: onCoverLeave,
  abort: abortCoverFlight,
  settle: settleCoverMotion,
  dispose: disposeCoverMotion,
} = useBookSheetCoverMotion({
  request: () => current.value,
  open: () => sheetOpen.value,
  stackZ: () => layerFlightZ(Math.max(0, ownDepth.value - 1)),
  preparePanel: (panel) => applyPanelPager(panel),
  originContext: sheetOriginContext,
})
const sheetMotionProps = computed(() => (shelfMotion.value ? {} : { enter: onCoverEnter, leave: onCoverLeave }))
watch(
  () => current.value?.id,
  (id, before) => {
    if (id && before && id !== before) abortCoverFlight('target-changed')
  },
)
const stopCoverNavigationAbort = abortBookFlightOnNavigation(useRouter(), (reason) => {
  pager.cancel()
  abortCoverFlight(reason)
  bookDetail?.markCloseReason('navigation')
})

const bookStore = useBookStore()
const libraryStore = useLibraryStore()
const genresStore = useGenresStore()
const coverHosts = { ...useCoverHosts(), proxy: false }

/** The Book a peek edge will show, from the caches the live sheet and SheetPeek already read. */
function pagerPeekBook(key: string) {
  const entry = libraryStore.entryByKey.get(key) ?? bookStore.page(key)?.entry ?? null
  return entry?.book ?? bookStore.page(key)?.book ?? searchStore.seenBook(key) ?? null
}

/** Warm both sides ahead (up to two Books each way) when the sheet opens or the active Book changes, so every peek edge is already populated before a swipe. */
function warmPagerKey(key: string): void {
  bookStore.prefetch(key)
  const warmCover = () => {
    const book = pagerPeekBook(key)
    if (!book) return
    if ('id' in book && genresStore.lookup(book.id) === undefined) void genresStore.loadBook(book.id)
    const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    preloadImage(coverPrefetch(book, 'xl', coverHosts, dpr))
  }
  if (pagerPeekBook(key)) {
    warmCover()
    return
  }
  void bookStore.load(key).then(warmCover, () => undefined)
}

function warmPagerAround(keys: readonly string[], index: number): void {
  if (index < 0 || index >= keys.length) return
  const targets = new Set([
    ...pagerPrefetchKeys(keys, index, 'prev'),
    ...pagerPrefetchKeys(keys, index, 'next'),
  ])
  for (const key of targets) warmPagerKey(key)
}
/** Bodies reached by paging (or a fresh open whose origin cover is painted) hold that artwork until their own cover is accepted and decoded. */
const pagedIn = ref(false)
const coverHandoff = shallowRef<HTMLElement | null>(null)
function markPagedIn(): void {
  pagedIn.value = true
}
function clearPagedIn(): void {
  pagedIn.value = false
  coverHandoff.value = null
  preparedHandoff = null
}
/** A dead copy of the painted cover artwork over the hero, never a second source for queries or focus. */
function prepareCoverHandoffClone(clone: HTMLElement): HTMLElement {
  clone.classList.remove('book-sheet-cover-art')
  clone.classList.add('cover-handoff-art')
  clone.setAttribute('data-cover-handoff-art', '')
  clone.setAttribute('aria-hidden', 'true')
  clone.removeAttribute('data-cover')
  clone.removeAttribute('data-book-cover-key')
  clone.removeAttribute('data-book-flight-id')
  clone.removeAttribute('id')
  clone.removeAttribute('data-testid')
  for (const element of clone.querySelectorAll<HTMLElement>('[data-cover], [id], [data-testid], [data-book-cover-key], [data-book-flight-id]')) {
    element.removeAttribute('data-cover')
    element.removeAttribute('data-book-cover-key')
    element.removeAttribute('data-book-flight-id')
    element.removeAttribute('id')
    element.removeAttribute('data-testid')
  }
  for (const image of clone.querySelectorAll('img')) {
    image.setAttribute('aria-hidden', 'true')
    image.setAttribute('draggable', 'false')
  }
  return clone
}
function peekHandoffArt(key: string): HTMLElement | null {
  const peek = prevKey.value === key ? prevPeekEl.value : nextKey.value === key ? nextPeekEl.value : null
  return peek?.querySelector<HTMLElement>('.sheet-cover-box > .book-sheet-cover-art') ?? null
}
/** Keeps the incoming peek's painted cover and glow over the committed hero until it is ready. */
function captureCoverHandoff(key: string): HTMLElement | null {
  const art = peekHandoffArt(key)
  if (!art) return null
  return prepareCoverHandoffClone(art.cloneNode(true) as HTMLElement)
}
/** Copies the peek's loaded/revealed classes onto its prepared clone, if it finished loading during the settle. */
function syncHandoffState(node: HTMLElement, art: HTMLElement | null): void {
  if (!art) return
  const originals = art.querySelectorAll<HTMLImageElement>('img')
  const copies = node.querySelectorAll<HTMLImageElement>('img')
  copies.forEach((copy, index) => {
    const original = originals[index]
    if (original && original.className !== copy.className) copy.className = original.className
  })
  const originalPool = art.querySelector<HTMLElement>('.pool')
  const pool = node.querySelector<HTMLElement>('.pool')
  if (originalPool && pool && originalPool.className !== pool.className) pool.className = originalPool.className
}
/** Longest settle waits for the clone's images; the peek stays posed underneath meanwhile. */
const HANDOFF_DECODE_TIMEOUT_MS = 400
type PreparedCoverHandoff = { key: string, node: HTMLElement, ready: Promise<void> }
let preparedHandoff: PreparedCoverHandoff | null = null
/**
 * Captures the incoming peek's cover while the settle runs and waits for the
 * cloned images to decode, so the clone's first painted frame already carries
 * the artwork instead of the sheet underlay (the whole-cover flash on a warm
 * pager swipe, where the hero is ready before a fresh clone paints).
 */
function prepareCoverHandoff(key: string): Promise<void> | void {
  if (preparedHandoff?.key === key) return preparedHandoff.ready
  const art = peekHandoffArt(key)
  if (!art) return
  const originals = [...art.querySelectorAll<HTMLImageElement>('img')]
  const node = captureCoverHandoff(key)
  if (!node) return
  const copies = [...node.querySelectorAll<HTMLImageElement>('img')]
  const decodes = copies.map((copy, index) => {
    const original = originals[index]
    if (!original?.complete || !original.naturalWidth || typeof copy.decode !== 'function') return Promise.resolve()
    return copy.decode().catch(() => undefined)
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, HANDOFF_DECODE_TIMEOUT_MS)
  })
  const ready = Promise.race([Promise.all(decodes).then(() => undefined), timeout]).then(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
  preparedHandoff = { key, node, ready }
  return ready
}
/** A cold first open starts from the tapped cover sheet, not the hero's still-loading xl derivative. */
function captureInitialCoverHandoff(): HTMLElement | null {
  const cover = current.value?.cover
  if (!cover || !cover.ratio || current.value?.restore || shelfMotion.value) return null
  const clone = cover.copy.cloneNode(true) as HTMLElement
  clone.classList.add('cover-handoff-sheet')
  return prepareCoverHandoffClone(clone)
}
const initialCoverHandoff = captureInitialCoverHandoff()
if (initialCoverHandoff) {
  coverHandoff.value = initialCoverHandoff
  pagedIn.value = true
}
function onCoverReady(): void {
  coverHandoff.value = null
  pagedIn.value = false
}
const pager = useBookSheetPager({
  enabled: () => sheetOpen.value && hasPager.value && !layersAbove.value,
  nextKey: () => nextKey.value,
  prevKey: () => prevKey.value,
  step: () => {
    const card = nextPeekEl.value ?? prevPeekEl.value
    if (!card) return window.innerWidth
    // Centre-to-centre includes the gap, regardless of the active panel's scroll clip.
    return Math.abs(card.offsetLeft + card.offsetWidth / 2 - window.innerWidth / 2)
  },
  panel: () => panelEl.value,
  cards: () => [prevBeyondPeekEl.value, prevPeekEl.value, nextPeekEl.value, nextBeyondPeekEl.value],
  onCommit: (key) => {
    const prepared = preparedHandoff?.key === key ? preparedHandoff.node : null
    preparedHandoff = null
    if (prepared) syncHandoffState(prepared, peekHandoffArt(key))
    coverHandoff.value = prepared ?? captureCoverHandoff(key)
    markPagedIn()
    emit('paginate', key, [...pagerKeys.value])
  },
  prepareCommit: (key) => prepareCoverHandoff(key),
})
watch(pager.settling, (settling) => {
  if (!settling) preparedHandoff = null
})
const pagerDragging = pager.dragging
useBookSheetReturnSpring(bodyEl, panelEl, {
  enabled: () => sheetOpen.value && !layersAbove.value && !pager.dragging.value && !pager.settling.value,
  resetKey: () => current.value,
})
watch([sheetOpen, pagerKeys, pagerIndexNow], ([open, keys, index]) => {
  if (!open || index < 0) return
  warmPagerAround(keys, index)
}, { immediate: true })

/**
 * The compact header observes the sentinel at the end of the hero title against
 * the single `[data-sheet-body]`, using the measured header inset. It only
 * toggles chrome (same controls, same focusable nodes); it never scrolls or
 * remounts the body.
 */
const {
  compact: compactHeader,
  evaluate: evaluateCompact,
} = useBookSheetCompact({
  body: () => bodyEl.value,
  header: () => headerEl.value,
  sentinel: () => bodyEl.value?.querySelector<HTMLElement>('[data-sheet-title-sentinel]') ?? null,
  active: () => sheetOpen.value,
})

/** Clear mirrors of the two controls around a sheet-centred title, so long titles truncate before either pill. */
function measureHeaderTitle() {
  const header = headerEl.value
  if (!header) return
  const box = header.getBoundingClientRect()
  if (!box.width) return
  const centre = box.left + box.width / 2
  const close = header.querySelector<HTMLElement>('[data-testid="book.sheet.close"] .round') ?? header.querySelector<HTMLElement>('[data-testid="book.sheet.close"]')
  const actions = header.querySelector<HTMLElement>('.sheet-actions, .action')
  const closeBox = close?.getBoundingClientRect()
  const actionsBox = actions?.getBoundingClientRect()
  const half = `${box.width / 2}px`
  header.style.setProperty('--book-title-clear-left', closeBox?.width ? `${Math.max(0, centre - closeBox.right)}px` : half)
  header.style.setProperty('--book-title-clear-right', actionsBox?.width ? `${Math.max(0, actionsBox.left - centre)}px` : half)
}

const surfaceStyle = computed(() => {
  const light = coverLight.value
  if (!light) return undefined
  return {
    ...sheetPoolOf(light),
    '--book-sheet-jacket': light.jacket,
    '--book-sheet-light': light.light,
    '--book-sheet-jacket-quiet': light.jacketQuiet,
    '--book-sheet-light-quiet': light.lightQuiet,
  }
})

function onReady(elements: { panel: HTMLElement; body: HTMLElement; header: HTMLElement }) {
  panelEl.value = elements.panel
  bodyEl.value = elements.body
  headerEl.value = elements.header
  ownDepth.value = depth.value
  applyPanelPager(elements.panel)
  void nextTick(() => {
    evaluateCompact()
    measureHeaderTitle()
  })
}

function onAnchorsChanged() {
  void nextTick(() => {
    evaluateCompact()
    measureHeaderTitle()
  })
}

watch([bodyEl, title], () => {
  void nextTick(() => {
    evaluateCompact()
    measureHeaderTitle()
  })
}, { flush: 'post' })
watch(
  [() => body.value?.hasBook, () => body.value?.collectionsAvailable, headerEl],
  () => void nextTick(measureHeaderTitle),
  { flush: 'post' },
)
watch(
  () => props.open,
  (value) => {
    if (value) void nextTick(() => {
      evaluateCompact()
      measureHeaderTitle()
    })
  },
)

function close() {
  emit('update:open', false)
}

function onReplaceKey(key: string) {
  emit('replaceKey', key)
}

function onAfterLeave() {
  settleFlight()
  clearPagedIn()
  settleCoverMotion()
  panelMovingObserver?.disconnect()
  panelMovingObserver = null
  panelMoving.value = true
  panelEl.value = null
  prevBeyondPeekEl.value = null
  prevPeekEl.value = null
  nextPeekEl.value = null
  nextBeyondPeekEl.value = null
  bodyEl.value = null
  headerEl.value = null
  coverLight.value = null
  emit('afterLeave')
}
onMounted(() => {
  window.addEventListener('resize', measureHeaderTitle, { passive: true })
})
onBeforeUnmount(() => window.removeEventListener('resize', measureHeaderTitle))
onBeforeUnmount(() => stopNavigationAbort())
onBeforeUnmount(() => disposeFlight())
onBeforeUnmount(() => stopCoverNavigationAbort())
onBeforeUnmount(() => disposeCoverMotion())
onBeforeUnmount(() => panelMovingObserver?.disconnect())
onBeforeUnmount(clearPagedIn)

</script>
<template>
  <UiSheet
    v-model:open="sheetOpen"
    testid="book.sheet"
    :title="title ?? ''"
    :show-title="true"
    :tone="compactHeader ? 'surface' : 'glass'"
    :compact="compactHeader"
    header-mode="fixed"
    header-layout="centered"
    size="full"
    :layer-href="current.href"
    :restore="current.restore ?? null"
    :enter="shelfMotion ? onSheetEnter : undefined"
    :leave="shelfMotion ? onSheetLeave : undefined"
    v-bind="sheetMotionProps"
    @ready="onReady"
    @after-leave="onAfterLeave"
  >
    <template #title>
      {{ title || t('common.sheet') }}
    </template>
    <template #actions>
      <UiRoundButton
        v-if="body?.collectionsAvailable"
        icon="plus"
        :label="t('collections.addTo')"
        data-testid="book.sheet.addToCollection"
        @click="body?.openCollections()"
      />
      <UiRoundButton
        v-if="body?.hasBook"
        icon="more"
        :label="t('book.options')"
        data-testid="book.options"
        @click="body?.openOptions()"
      />
    </template>
    <div
      v-if="current"
      class="book-sheet-surface relative"
      :class="coverLight ? 'has-cover-light' : undefined"
      :style="surfaceStyle"
      :data-cover-light="coverLight ? '' : undefined"
      :inert="body?.comicOpening || undefined"
      @click.capture="rememberNotesLink"
    >
      <div class="book-sheet-measure relative">
        <BookDetailBody
          ref="body"
          :key="current.id"
          :page-key="current.key"
          :with-member="current.withMember ?? null"
          :scroll-root="bodyEl"
          :layers-above="layersAbove"
          :volume="volumeHero"
          :restore-about-expanded="current.restore?.aboutExpanded ?? false"
          :cover-ratio="current.cover?.ratio ?? null"
          :cover-instant="pagedIn"
          :cover-handoff="coverHandoff"
          @volume-face="onVolumeFace"
          @replace-key="onReplaceKey"
          @removed="close"
          @title-change="title = $event"
          @anchors="onAnchorsChanged"
          @cover-light="coverLight = $event"
          @cover-ready="onCoverReady"
        />
      </div>
    </div>
  </UiSheet>
  <Teleport
    v-if="headerEl"
    :to="headerEl"
  >
    <div
      class="book-sheet-veil"
      aria-hidden="true"
    >
      <div class="book-sheet-veil__layer book-sheet-veil__layer--1" />
      <div class="book-sheet-veil__layer book-sheet-veil__layer--2" />
      <div class="book-sheet-veil__layer book-sheet-veil__layer--3" />
      <div class="book-sheet-veil__layer book-sheet-veil__layer--4" />
      <div class="book-sheet-veil__fallback" />
    </div>
  </Teleport>
  <Teleport
    v-if="panelEl"
    :to="panelEl"
  >
    <button
      v-if="prevKey && props.open"
      type="button"
      class="book-sheet-pager-step"
      data-side="prev"
      data-testid="book.sheet.pagerPrev"
      :aria-label="t('book.previousBook')"
      @click="pager.step('prev')"
    />
    <button
      v-if="nextKey && props.open"
      type="button"
      class="book-sheet-pager-step"
      data-side="next"
      data-testid="book.sheet.pagerNext"
      :aria-label="t('book.nextBook')"
      @click="pager.step('next')"
    />
  </Teleport>
  <Teleport to="body">
    <div
      v-if="pagerVisible && props.open"
      class="book-sheet-pager"
      :class="current?.restore ? undefined : 'book-sheet-pager-enter'"
      :style="pagerRootStyle"
      :data-dragging="pagerDragging ? '' : undefined"
      data-testid="book.sheet.pager"
      aria-hidden="true"
      inert
    >
      <div
        v-if="prevBeyondKey"
        ref="prevBeyondPeekEl"
        class="book-sheet-peek"
        data-side="prev-beyond"
        data-testid="book.sheet.pagerPrevBeyond"
        :data-key="prevBeyondKey"
      >
        <BookSheetPeek
          :key="prevBeyondKey"
          :book-key="prevBeyondKey"
          :revealed="false"
        />
        <div class="book-sheet-peek-dim" />
      </div>
      <div
        v-if="prevKey"
        ref="prevPeekEl"
        class="book-sheet-peek"
        data-side="prev"
        data-testid="book.sheet.peekPrev"
        :data-key="prevKey"
      >
        <BookSheetPeek
          :key="prevKey"
          :book-key="prevKey"
          :revealed="pager.incoming.value === 'prev'"
        />
        <div class="book-sheet-peek-dim" />
      </div>
      <div
        v-if="nextKey"
        ref="nextPeekEl"
        class="book-sheet-peek"
        data-side="next"
        data-testid="book.sheet.peekNext"
        :data-key="nextKey"
      >
        <BookSheetPeek
          :key="nextKey"
          :book-key="nextKey"
          :revealed="pager.incoming.value === 'next'"
        />
        <div class="book-sheet-peek-dim" />
      </div>
      <div
        v-if="nextBeyondKey"
        ref="nextBeyondPeekEl"
        class="book-sheet-peek"
        data-side="next-beyond"
        data-testid="book.sheet.pagerNextBeyond"
        :data-key="nextBeyondKey"
      >
        <BookSheetPeek
          :key="nextBeyondKey"
          :book-key="nextBeyondKey"
          :revealed="false"
        />
        <div class="book-sheet-peek-dim" />
      </div>
    </div>
  </Teleport>
  <Teleport to="body">
    <div
      v-if="bottomFadeVisible"
      class="book-sheet-bottom-fade screen-bottom"
      :class="hasPager && 'book-sheet-bottom-fade--pager'"
      :style="bottomFadeStyle"
      data-testid="book.sheet.bottomFade"
      aria-hidden="true"
      inert
    />
  </Teleport>
</template>

<style>
/* UiSheet still owns lift, drag, focus, history and the only scroller. Clip at
   the moving panel, not the inner measure: the atmosphere runs edge to edge. */
[data-testid='book.sheet.scrim'] {
  background: color-mix(in srgb, var(--color-scrim) 68%, transparent);
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.75)) saturate(1.15);
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.75)) saturate(1.15);
}
html[data-glass='off'] [data-testid='book.sheet.scrim'] {
  background: var(--color-surface-stage);
}
section.sheet[data-testid='book.sheet'][data-book-pager],
.book-sheet-pager {
  --book-pager-inset: max(var(--spacing-md), (100vw - var(--size-max-content)) / 2);
}
section.sheet[data-testid='book.sheet'][data-book-pager] {
  inset-inline: var(--book-pager-inset);
  width: auto;
  margin-inline: 0;
  touch-action: pan-y pinch-zoom;
}
section.sheet[data-testid='book.sheet'] {
  --book-controls: calc(var(--spacing-md) + var(--size-touch) + var(--spacing-bar));
  max-width: none;
  padding-bottom: 0;
  overflow: clip;
  border-radius: var(--radius-book-sheet) var(--radius-book-sheet) 0 0;
  background: var(--color-surface);
}
@media (orientation: portrait) {
  section.sheet[data-testid='book.sheet'] {
    /* The base subtracts bar-top + sm, including while following the keyboard. */
    --bar-top: max(var(--safe-area-top, 0px), var(--spacing-book-sheet-top) - var(--spacing-sm));
  }
}
section.sheet[data-testid='book.sheet'] [data-sheet-body] {
  padding: 0;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scroll-padding-bottom: calc(var(--float-bottom) + var(--size-tab-bar) + var(--spacing-md));
  scroll-padding-top: calc(var(--book-controls) + var(--spacing-ms));
}
/* The page recedes under the floating tabs; this layer is above the pager and
   its peeks, so the fade stays at the screen's bottom edge through every swipe.
   `screen-bottom` follows iOS's stranded-viewport pan like the sheet itself. */
.book-sheet-bottom-fade {
  position: fixed;
  right: 0;
  left: 0;
  height: calc(var(--float-bottom) + var(--size-tab-bar) + var(--spacing-md));
  pointer-events: none;
  background: linear-gradient(to top, var(--color-surface) var(--float-bottom), transparent 100%);
}
.book-sheet-bottom-fade--pager {
  right: max(var(--spacing-md), (100vw - var(--size-max-content)) / 2);
  left: max(var(--spacing-md), (100vw - var(--size-max-content)) / 2);
}
/* Keep the standard fixed controls in their sibling, but float them above
   the scrolling artwork. No new hit plane over the hero. */
.book-sheet-peek .sheet-header,
[data-testid='book.sheet.header'] {
  position: absolute;
  inset: 0 0 auto;
  z-index: 1;
  padding: var(--spacing-md) calc(var(--spacing-md) + var(--safe-area-right, 0px)) var(--spacing-bar) calc(var(--spacing-md) + var(--safe-area-left, 0px));
  transition: background-color var(--duration-standard) var(--ease-standard);
}
.book-sheet-peek .sheet-header[data-tone='glass'],
[data-testid='book.sheet.header'][data-tone='glass'] {
  background: transparent;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
/* Compact: a clear progressive scroll-edge blur, no solid backing. Four
   masked backdrop-filter layers add up to --blur-chrome at the top edge and
   fall to fully clear content; glass off and reduced transparency use the
   opaque surface gradient fallback instead. Taps are intercepted in compact. */
[data-testid='book.sheet.header'][data-compact] {
  pointer-events: auto;
  background: transparent;
  box-shadow: none;
}
[data-testid='book.sheet.header'] > .book-sheet-veil {
  position: absolute;
  inset: calc(var(--spacing-md) - var(--book-sheet-page-top, var(--spacing-md))) 0 calc(-1 * var(--spacing-lg));
  z-index: -1;
  pointer-events: none;
}
.book-sheet-veil__layer,
.book-sheet-veil__fallback {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity var(--duration-instant) var(--ease-standard);
}
[data-testid='book.sheet.header'][data-compact] .book-sheet-veil > * {
  opacity: 1;
  transition-delay: 0ms;
}
.book-sheet-veil__layer--1 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.045));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.045));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 78%, transparent 100%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 78%, transparent 100%);
}
.book-sheet-veil__layer--2 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.13));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.13));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 55%, transparent 82%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 55%, transparent 82%);
}
.book-sheet-veil__layer--3 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.34));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.34));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 30%, transparent 58%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 30%, transparent 58%);
}
.book-sheet-veil__layer--4 {
  -webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.9));
  backdrop-filter: blur(calc(var(--blur-chrome) * 0.9));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, transparent 32%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, transparent 32%);
}
.book-sheet-veil__fallback {
  display: none;
  background: linear-gradient(to bottom, var(--color-surface-sheet) 0%, var(--color-surface-sheet) 48%, transparent 100%);
}
html[data-glass='off'] .book-sheet-veil__layer {
  display: none;
}
html[data-glass='off'] .book-sheet-veil__fallback {
  display: block;
}
/* A fast upward scroll back into the sheet drops the veil and title together,
   with no fade to trail behind the already-clear hero title. */
[data-testid='book.sheet.header'][data-compact-exit-fast] .book-sheet-veil > *,
[data-testid='book.sheet.header'][data-compact-exit-fast] h2 {
  transition: none;
}
/* The stuck compact header shows only its blurred veil; remove the bottom rule. */
[data-testid='book.sheet.header'][data-compact] .rule,
[data-testid='book.sheet.header'][data-compact] .rule.on {
  opacity: 0;
}
.book-sheet-peek .sheet-header > span:first-child,
[data-testid='book.sheet.header'] > span:first-child {
  top: var(--spacing-sm);
  height: var(--spacing-xs);
}
.book-sheet-peek .sheet-header .round,
[data-testid='book.sheet.header'] .round {
  width: var(--size-touch);
  height: var(--size-touch);
}
.book-sheet-peek .sheet-header svg,
[data-testid='book.sheet.header'] svg {
  width: var(--spacing-lg);
  height: var(--spacing-lg);
}
.book-sheet-peek .sheet-header :is([data-testid='book.sheet.peek.close'] .round, .sheet-actions),
[data-testid='book.sheet.header'] :is([data-testid='book.sheet.close'] .round, .sheet-actions) {
  background-color: color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, var(--color-surface-sheet))) 72%, color-mix(in srgb, var(--color-surface-sheet) var(--glass-solid, 0%), var(--color-glass)));
  background-color: color-mix(in srgb, var(--color-surface-sheet) 42%, transparent);
  -webkit-backdrop-filter: blur(var(--blur-chrome));
  backdrop-filter: blur(var(--blur-chrome));
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--color-ink) 14%, transparent),
    inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-ink) 22%, transparent),
    0 var(--spacing-xs) var(--spacing-inset) color-mix(in srgb, var(--color-surface-stage) 10%, transparent);
}
[data-testid='book.sheet.header'][data-compact] :is([data-testid='book.sheet.close'] .round, .sheet-actions) {
  background-color: var(--color-fill);
}
.book-sheet-peek .sheet-header .sheet-actions,
[data-testid='book.sheet.header'] .sheet-actions {
  padding-inline: var(--spacing-xs);
}
/* The title stays in the accessibility tree and centred in the available
   space, never behind the wider two-action pill. */
/* The title is centred in the whole sheet, not in the gap between uneven controls;
   its max width is measured from both pills' inner edges so it never overlaps. */
[data-testid='book.sheet.header'] > div {
  position: static;
  justify-content: space-between;
}
[data-testid='book.sheet.header'] h2 {
  position: absolute;
  top: calc(var(--spacing-md) + var(--size-touch) / 2);
  left: 50%;
  width: max-content;
  max-width: calc(100% - (var(--size-touch) * 3 + var(--spacing-sm) * 2));
  max-width: calc(2 * min(var(--book-title-clear-left, 50vw), var(--book-title-clear-right, 50vw)) - var(--spacing-sm));
  padding-top: var(--spacing-xs);
  font-family: var(--book-title-font, var(--font-serif));
  font-size: var(--text-callout);
  font-weight: var(--font-weight-medium);
  line-height: var(--text-callout--line-height);
  letter-spacing: var(--text-book-title--letter-spacing);
  transform: translate(-50%, -50%);
  transition: opacity var(--duration-instant) var(--ease-standard);
}
[data-testid='book.sheet.header']:not([data-compact]) h2 {
  opacity: 0;
}
/* The title waits for the veil to cover the hero title, then fades in at its
   fixed centre. Leaving, both clear together over the instant token (or at
   once when the upward scroll back to the sheet is fast). */
[data-testid='book.sheet.header'][data-compact] h2 {
  opacity: 1;
  transition: opacity var(--duration-exit) var(--ease-standard) var(--duration-instant);
}
.book-sheet-surface {
  --book-card-fill: var(--color-surface-raised);
  --book-card-edge: var(--color-hairline);
  min-height: 100%;
  padding: var(--book-controls) var(--safe-area-right, 0px) calc(var(--spacing-xxl) + var(--size-tab-bar) + max(var(--float-bottom), var(--safe-area-bottom, 0px)) + var(--viewport-pan, 0px)) var(--safe-area-left, 0px);
}
/* Keep the raised cover below the fixed header even without scroll timelines. */
section.sheet[data-testid='book.sheet'] .book-sheet-measure {
  isolation: isolate;
}
.book-sheet-measure {
  max-width: var(--size-max-content);
  margin-inline: auto;
  --book-sheet-card-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent) 24%, var(--color-hairline-strong)), 0 var(--spacing-ms) var(--spacing-ms) color-mix(in srgb, var(--color-surface-stage) 15%, transparent);
}
/* The strong reflected light is confined to the jacket. The title, byline
   and chips sit over its bounded tail. Scroll the whole pool away with the
   cover, leaving the surface (not a fixed tint) under the lower cards. */
.book-sheet-surface.has-cover-light {
  --pool: color-mix(in srgb, var(--book-sheet-reflection) 61%, transparent);
  --jacket: color-mix(in srgb, var(--book-sheet-pigment) 74%, var(--color-surface-sheet));
  --tail: color-mix(in srgb, var(--book-sheet-pigment) 41%, var(--color-surface-sheet));
  --wash: var(--color-surface-sheet);
  background:
    radial-gradient(ellipse var(--size-sheet-glow-width) var(--size-sheet-glow-height) at 48% var(--size-sheet-glow-top), var(--pool), transparent),
    linear-gradient(var(--jacket), var(--tail) var(--size-sheet-tint-fade), var(--wash) var(--size-sheet-tint-clear), var(--color-surface) var(--size-sheet-tint-end));
}
@media (prefers-color-scheme: light) {
  :root:not([data-theme]) .book-sheet-surface.has-cover-light {
    --pool: var(--book-sheet-light-quiet);
    --jacket: var(--book-sheet-jacket-quiet);
    --tail: color-mix(in srgb, var(--jacket) 35%, var(--color-surface));
    --wash: var(--color-surface);
  }
}
:is([data-theme='light'], [data-theme='sepia']) .book-sheet-surface.has-cover-light {
  --pool: var(--book-sheet-light-quiet);
  --jacket: var(--book-sheet-jacket-quiet);
  --tail: color-mix(in srgb, var(--jacket) 35%, var(--color-surface));
  --wash: var(--color-surface);
}

/* Keep the action clear of the floating tabs on a busy hero. */
.book-sheet-measure .sheet-hero {
  --spacing-sheet-title-gap: var(--spacing-lg);
}
.book-sheet-measure .sheet-chips:has(.sheet-goodreads):has(.sheet-genres) {
  margin-inline: calc(-1 * var(--spacing-ms));
}
.book-sheet-measure .sheet-chips:has(.sheet-goodreads) :is(.sheet-chip, .sheet-genres-edit, .sheet-goodreads-chip) {
  padding-inline: var(--spacing-sm);
}
@media (width < 24rem) {
  .book-sheet-measure .sheet-chips:has(.sheet-genres .sheet-chip) .sheet-goodreads-name {
    position: absolute;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}
/* Below the hero action, the book becomes a single page. Keep the same break
   on the inert neighbours so the incoming sheet lands without a surface swap. */
.book-sheet-page {
  position: relative;
  margin-top: clamp(var(--spacing-xl), 6svh, var(--spacing-xxxl));
  padding: var(--spacing-lg) var(--spacing-ml) 0;
  background: var(--color-surface);
  box-shadow: 0 0 0 100vmax var(--color-surface);
  clip-path: inset(0 -100vmax -100vmax);
}
.book-sheet-page .sheet-log h2.eyebrow,
.book-sheet-page [data-testid='history.title'],
.book-sheet-page [data-testid='book.readers'] h2.eyebrow,
.book-sheet-page [data-testid='book.authorMore'] h2.eyebrow {
  font: var(--text-title--font-weight) var(--text-title)/var(--text-title--line-height) var(--font-serif);
  color: var(--color-ink);
  letter-spacing: normal;
  text-transform: none;
}
.book-sheet-page .sheet-log h2.eyebrow {
  padding-inline-end: var(--size-touch);
  min-width: 0;
  overflow-wrap: anywhere;
}
.book-sheet-page .sheet-log > div:first-child {
  margin-bottom: var(--spacing-md);
}
.book-sheet-page [data-testid='history'] > div:first-child {
  flex-wrap: wrap;
  gap: var(--spacing-sm);
}
.book-sheet-page .sheet-meta {
  row-gap: var(--spacing-md);
}
.book-sheet-page .sheet-meta .meta-value,
.book-sheet-page .sheet-links {
  font-size: var(--text-subhead);
  line-height: var(--text-subhead--line-height);
}
.book-sheet-page .sheet-links {
  column-gap: var(--spacing-md);
}
.book-sheet-page [data-testid='book.actionPair'] {
  padding: 0;
  margin-top: var(--spacing-ms);
  border-top: var(--stroke-hairline) solid var(--color-hairline);
}
.book-sheet-page [data-testid='book.actionPair'] > div {
  border-radius: 0;
  background: none;
  box-shadow: none;
}
.book-sheet-page .action-pair .sheet-row,
.book-sheet-page [data-testid='book.collections'].collections-card {
  padding-inline: 0;
}
.book-sheet-page [data-testid='book.collections'].collections-card {
  border-top: var(--stroke-hairline) solid var(--color-hairline);
  margin: 0;
}
.book-sheet-page [data-testid='book.readers'] section,
.book-sheet-page [data-testid='book.authorMore'],
.book-sheet-page [data-testid='book.readingLog'] section,
.book-sheet-page [data-testid='history'] {
  margin: 0;
  padding: var(--spacing-lg) 0;
  border-top: var(--stroke-hairline) solid var(--color-hairline);
  background: none;
  border-radius: 0;
  box-shadow: none;
}

/* Apple Books-like scroll expansion, on the sheet's own body scroller. The
   panel keeps a constant full-viewport box (only a paint mask, never resized
   by scroll) so the scroller and its content never reflow while scrolling;
   the scroll timeline animates only paint/composite properties: clip-path,
   transform and opacity. At scroll 0 the clip reproduces the inset rounded
   sheet exactly (top rest inset, 480px centred max width, 38px corners) and
   the header rides with it; expanded it is the full-bleed page. The constant
   surface padding (controls + rest inset) keeps content at the same screen y
   the old layout animation produced (rest cover y unchanged, expanded y emits
   the same 64px travel). Reduced motion or unsupported clients keep the
   fixed rounded sheet base outside this guard. */
@media (width < 48rem) and (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: --book-sheet-scroll) and (scroll-timeline-name: --book-sheet-scroll) and (timeline-scope: --book-sheet-scroll) and (animation-range: 0px 1px) {
    section.sheet[data-testid='book.sheet'] {
      --book-sheet-rest-top: calc(var(--bar-top) + var(--spacing-sm));
      --book-sheet-page-top: max(var(--safe-area-top, 0px), var(--spacing-bar-top));
      --book-sheet-rest-side: max(var(--book-pager-inset, 0px), (100vw - var(--size-max-content)) / 2);
      timeline-scope: --book-sheet-scroll;
      top: 0;
      height: 100dvh;
      max-height: none;
      max-width: none;
      width: 100%;
      border-radius: 0;
      background: var(--color-surface);
      box-shadow: none;
      /* Rest clip stays when the scroll timeline is not attached yet (a new paged body). */
      clip-path: inset(var(--book-sheet-rest-top) var(--book-sheet-rest-side) 0 round var(--radius-book-sheet) var(--radius-book-sheet) 0 0);
      animation: book-sheet-expand linear both;
      animation-timeline: --book-sheet-scroll;
      animation-range: 0px var(--spacing-xxxl);
    }
    /* Keep the same line breaks throughout expansion. Only the mask and controls travel. */
    section.sheet[data-testid='book.sheet'][data-book-pager] {
      inset-inline: 0;
    }
    section.sheet[data-testid='book.sheet'][data-book-pager] .book-sheet-measure {
      width: calc(100% - 2 * var(--book-pager-inset));
    }
    /* The page already has its reading width behind the expanding mask. */
    section.sheet[data-testid='book.sheet'][data-book-pager] .book-sheet-page,
    .book-sheet-peek .book-sheet-page {
      margin-inline: calc(-1 * var(--spacing-ms));
    }
    section.sheet[data-testid='book.sheet'] .book-sheet-pager-step {
      --book-sheet-header-shift: var(--book-sheet-rest-side);
      animation: book-sheet-header-side linear both;
      animation-timeline: --book-sheet-scroll;
      animation-range: 0px var(--spacing-xxxl);
    }
    section.sheet[data-testid='book.sheet'] .book-sheet-pager-step[data-side='next'] {
      --book-sheet-header-shift: calc(-1 * var(--book-sheet-rest-side));
    }
    section.sheet[data-testid='book.sheet'] [data-sheet-body] {
      scroll-timeline-name: --book-sheet-scroll;
      scroll-timeline-axis: block;
      overflow-anchor: none;
    }
    section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'] {
      animation: book-sheet-header-in linear both;
      animation-timeline: --book-sheet-scroll;
      animation-range: 0px var(--spacing-xxxl);
    }
    /* Wider narrow phones: the rest clip is a centred 480px sheet, so its
       controls slide in from the clip sides while the header box stays wide
       (the panel clip masks the rest). Transform only, no header padding. */
    section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'] [data-testid='book.sheet.close'] {
      --book-sheet-header-shift: var(--book-sheet-rest-side);
      animation: book-sheet-header-side linear both;
      animation-timeline: --book-sheet-scroll;
      animation-range: 0px var(--spacing-xxxl);
    }
    section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'] .sheet-actions {
      --book-sheet-header-shift: calc(-1 * var(--book-sheet-rest-side));
      animation: book-sheet-header-side linear both;
      animation-timeline: --book-sheet-scroll;
      animation-range: 0px var(--spacing-xxxl);
    }
    section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'] > span[aria-hidden='true']:not(.rule) {
      animation: book-sheet-grabber linear both;
      animation-timeline: --book-sheet-scroll;
      animation-range: 0px var(--spacing-xxxl);
    }
    section.sheet[data-testid='book.sheet'] .book-sheet-surface {
      padding-top: calc(var(--book-controls) + var(--book-sheet-rest-top));
      overflow: clip;
    }
    /* Keep the cover-light atmosphere aligned with the old panel coordinate space:
       the surface box is now full-height and clipped at rest, so its own
       background would sit 46px ahead of the visible sheet top. A paint-only
       pseudo layer starts at the clip edge and slides to the expanded surface,
       and compensates the 480px rest column gradient centre on wider phones. */
    section.sheet[data-testid='book.sheet'] .book-sheet-surface.has-cover-light {
      background: none;
      isolation: isolate;
    }
    section.sheet[data-testid='book.sheet'] .book-sheet-surface.has-cover-light::before {
      content: '';
      position: absolute;
      inset: 0;
      z-index: -1;
      pointer-events: none;
      background:
        radial-gradient(ellipse var(--size-sheet-glow-width) var(--size-sheet-glow-height) at 48% var(--size-sheet-glow-top), var(--pool), transparent),
        linear-gradient(var(--jacket), var(--tail) var(--size-sheet-tint-fade), var(--wash) var(--size-sheet-tint-clear), var(--color-surface) var(--size-sheet-tint-end));
      animation: book-sheet-atmosphere linear both;
      animation-timeline: --book-sheet-scroll;
      animation-range: 0px var(--spacing-xxxl);
    }
  }
}
@keyframes book-sheet-expand {
  from {
    clip-path: inset(var(--book-sheet-rest-top) var(--book-sheet-rest-side) 0 round var(--radius-book-sheet) var(--radius-book-sheet) 0 0);
  }
  to {
    clip-path: inset(0 round 0);
  }
}
@keyframes book-sheet-atmosphere {
  from { transform: translate(calc(var(--book-sheet-rest-side) / 25), var(--book-sheet-rest-top)); }
  to { transform: translate(0, 0); }
}
@keyframes book-sheet-header-in {
  from { transform: translateY(var(--book-sheet-rest-top)); }
  to { transform: translateY(calc(var(--book-sheet-page-top) - var(--spacing-md))); }
}
@keyframes book-sheet-header-side {
  from { transform: translateX(var(--book-sheet-header-shift, 0px)); }
  to { transform: translateX(0); }
}
@keyframes book-sheet-grabber {
  from { opacity: 1; transform: translateY(0); }
  to { opacity: 0; transform: translateY(calc(var(--spacing-md) - var(--book-sheet-page-top))); }
}
@media (prefers-reduced-transparency: reduce) {
  .book-sheet-veil__layer {
    display: none;
  }
  .book-sheet-veil__fallback {
    display: block;
  }
  [data-testid='book.sheet.scrim'] {
    background: var(--color-surface-stage);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  [data-testid='book.sheet.header'],
  .book-sheet-veil > *,
  [data-testid='book.sheet.header'] h2,
  [data-testid='book.sheet.header'][data-compact] h2 {
    transition: none;
  }
  .book-sheet-peek-reveal {
    animation: none;
  }
}
/* Unscoped: the measured flight layer and its clone volume are built by
   useShelfBookFlight outside the transformed sheet; the controller places this
   layer at the host layer's ordered flight rank (above the panel, below the
   scanner and the next layer's scrim), marked moving only while the clock runs. */
.shelf-flight-layer {
  position: fixed;
  inset: 0;
  contain: layout paint;
  pointer-events: none;
}
.shelf-flight-layer:empty {
  display: none;
}
.shelf-flight-clone {
  position: fixed;
  transform-origin: 0 0;
  will-change: transform;
}
/* Same pose and jacket highlights on both sides of the handoff. The row
   projection already includes its own rotation, so ease in the resting lean
   inside the measured stage, never on the landing box or row projection. */
.detail-volume:not([data-reduced]) .detail-volume__stage,
.shelf-flight-stage {
  transform: rotateX(calc(-3deg * var(--volume-arrival, 1))) rotateY(calc(16deg * var(--volume-arrival, 1)));
}
.detail-volume__stage::before,
.shelf-flight-stage::before {
  content: '';
  position: absolute;
  inset: 5% 5% 1%;
  box-shadow: var(--shadow-cover);
  opacity: var(--volume-arrival, 1);
}
.detail-volume__front::after,
.detail-volume__back::after,
.shelf-flight-front::after,
.shelf-flight-back::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--color-scrim), var(--color-hairline-strong) 2%, transparent 3%, color-mix(in srgb, var(--color-scrim) 50%, transparent) 5%, var(--color-hairline-strong) 6%, transparent 9%);
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline-strong);
  opacity: var(--volume-arrival, 1);
}
.shelf-flight-volume {
  --volume-thickness: calc(var(--volume-width) * .14);
  position: relative;
  width: 100%;
  height: 100%;
  perspective: calc(var(--volume-width) * 5.6);
}
.shelf-flight-stage {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  transform-style: preserve-3d;
}
.shelf-flight-book {
  position: absolute;
  inset: 0;
  transform-style: preserve-3d;
  transform: rotateX(var(--volume-tilt, 0deg)) rotateY(var(--volume-turn, 0deg));
}
.shelf-flight-face {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: var(--radius-cover-lg);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}
.shelf-flight-front {
  transform: translateZ(calc(var(--volume-thickness) / 2));
  background-color: var(--volume-cloth);
}
.shelf-flight-back {
  transform: rotateY(180deg) translateZ(calc(var(--volume-thickness) / 2));
  background-color: var(--volume-cloth);
  color: var(--color-cloth-ink);
}
.shelf-flight-spine,
.shelf-flight-pageEdge {
  top: 50%;
  left: 50%;
  right: auto;
  bottom: auto;
  width: var(--volume-thickness);
  height: 100%;
  border-radius: var(--radius-cover-sm);
}
.shelf-flight-spine {
  display: flex;
  align-items: center;
  justify-content: center;
  transform: translate(-50%, -50%) rotateY(-90deg) translateZ(calc(var(--volume-width, 160px) / 2));
  background-color: color-mix(in srgb, var(--volume-cloth) 78%, var(--color-ink));
  color: var(--color-cloth-ink);
}
.shelf-flight-pageEdge {
  transform: translate(-50%, -50%) rotateY(90deg) translateZ(calc(var(--volume-width, 160px) / 2));
  background-color: var(--color-surface-raised);
  background-image: repeating-linear-gradient(
    to bottom,
    color-mix(in srgb, var(--color-ink-faint) 36%, transparent) 0 var(--stroke-hairline),
    transparent var(--stroke-hairline) var(--spacing-xxs)
  );
}
.shelf-flight-art {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.shelf-flight-cloth {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xxs);
  width: 100%;
  height: 100%;
  padding: var(--spacing-sm);
  color: var(--color-cloth-ink);
}
.shelf-flight-cloth--front {
  align-items: center;
  justify-content: center;
  text-align: center;
}
.shelf-flight-cloth--back {
  align-items: flex-start;
  justify-content: flex-start;
  text-align: left;
}
.shelf-flight-spine-title {
  writing-mode: vertical-rl;
  max-height: 90%;
  overflow: hidden;
  font-size: var(--text-meta);
  line-height: var(--text-meta--line-height);
}
.shelf-flight-title {
  text-wrap: balance;
}
.shelf-flight-meta {
  font-size: var(--text-meta);
  line-height: var(--text-meta--line-height);
}
.shelf-flight-blurb {
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-cloth-ink);
  opacity: 0.86;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 6;
  font-size: var(--text-footnote);
}
/* 2D cover-origin flight layer: above the sheet panel, below the next layer's scrim. */
[data-book-sheet-hidden] {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none;
}
.book-cover-flight-layer {
  contain: layout paint;
  pointer-events: none;
}
.book-cover-flight-copy {
  box-sizing: border-box;
  transform-origin: 0 0;
}
/* Neighbour cards grow in with the active sheet, never standing alone beside a collapsed panel. */
.book-sheet-pager-enter {
  animation: book-sheet-pager-in var(--duration-standard) var(--ease-sheet) both;
}
@keyframes book-sheet-pager-in {
  from {
    clip-path: inset(28% 0 24% 0 round var(--radius-book-sheet));
    opacity: 0;
  }
}
.book-sheet-pager {
  --book-pager-card-width: calc(100vw - 2 * var(--book-pager-inset));
  --book-pager-gap: var(--spacing-xs);
  position: fixed;
  inset: 0;
  overflow: clip;
  contain: layout paint;
  pointer-events: none;
}
.book-sheet-peek {
  position: fixed;
  top: calc(var(--bar-top) + var(--spacing-sm) + var(--spacing-md));
  bottom: calc(-1 * var(--spacing-md));
  width: var(--book-pager-card-width);
  overflow: hidden;
  border-radius: var(--radius-book-sheet) var(--radius-book-sheet) 0 0;
  background: var(--color-surface-sheet);
  box-shadow:
    0 var(--spacing-sm) var(--spacing-lg) color-mix(in srgb, var(--color-surface-stage) 45%, transparent),
    inset 0 0 0 var(--stroke-hairline) var(--color-hairline);
}
.book-sheet-peek-dim {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  z-index: 2;
  background: color-mix(in srgb, var(--color-scrim) 38%, transparent);
}
.book-sheet-peek[data-side='prev'] {
  left: calc(var(--book-pager-inset) - var(--book-pager-card-width) - var(--book-pager-gap));
}
.book-sheet-peek[data-side='next'] {
  left: calc(var(--book-pager-inset) + var(--book-pager-card-width) + var(--book-pager-gap));
}
.book-sheet-peek[data-side='prev-beyond'] {
  left: calc(var(--book-pager-inset) - 2 * var(--book-pager-card-width) - 2 * var(--book-pager-gap));
}
.book-sheet-peek[data-side='next-beyond'] {
  left: calc(var(--book-pager-inset) + 2 * var(--book-pager-card-width) + 2 * var(--book-pager-gap));
}
.book-sheet-peek > * {
  pointer-events: none;
}
/* The incoming neighbour fades/slides in from its own edge when a drag reveals it. */
.book-sheet-peek-reveal {
  animation: book-sheet-peek-reveal var(--duration-sheet) var(--ease-standard) both;
}
.book-sheet-peek[data-side='next'] .book-sheet-peek-reveal {
  --book-sheet-peek-from: var(--spacing-xl) 0;
}
.book-sheet-peek[data-side='prev'] .book-sheet-peek-reveal {
  --book-sheet-peek-from: calc(-1 * var(--spacing-xl)) 0;
}
@keyframes book-sheet-peek-reveal {
  from {
    opacity: 0;
    translate: var(--book-sheet-peek-from, 0 0);
  }
  to {
    opacity: 1;
    translate: 0 0;
  }
}
/* Single-tap alternative to the swipe, inside the active panel's edge padding (not inert). */
.book-sheet-pager-step {
  position: absolute;
  top: 50%;
  z-index: 2;
  width: calc(var(--spacing-md) + var(--spacing-sm));
  height: calc(var(--spacing-xxxl) * 1.5);
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  translate: 0 -50%;
}
.book-sheet-pager-step[data-side='prev'] {
  left: 0;
}
.book-sheet-pager-step[data-side='next'] {
  right: 0;
}
.book-sheet-pager-step:focus-visible {
  outline: var(--stroke-focus) solid var(--color-accent);
  outline-offset: calc(-1 * var(--stroke-focus));
}
@media (orientation: portrait) {
  .book-sheet-pager {
    --bar-top: max(var(--safe-area-top, 0px), var(--spacing-book-sheet-top) - var(--spacing-sm));
  }
}
</style>
