<script setup lang="ts">
// The Book sheet owns the moving panel, header and Cover light. The shared
// body owns the untransformed landing box and the content below it. Only a
// measured shelf activation supplies the live volume and coordinated motion.
//
// Props `request: BookOpen` and `open: boolean`; emits `update:open(false)`,
// `afterLeave` and `replaceKey(key)`. The sheet owns the base `UiSheet`
// presentation (standard fixed header, close ✕, `+` Add to collection and `⋯`
// Options from the body's exposed commands), the layer address
// (`layerHref=request.href`, validated by the base history owner), and keeps the
// request/body until the sheet has fully left. It mounts closed and opens after
// mount (`useOpenOnMount`), so the lazy component never misses the layer/focus
// watchers. The body is keyed by the request id: an edition change replaces the
// address of the same request without remounting the body; a different Book
// gets a fresh request and body.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { BookDetailHost } from '~/composables/useBookDetailContent'
import { useBookSheetCompact } from '~/composables/useBookSheetCompact'
import { useBookSheetScrollReset } from '~/composables/useBookSheetScroll'
import { useOpenOnMount } from '~/composables/useOpenOnMount'
import { useShelfBookFlight, usesShelfFlightMotion, type ShelfVolumeData } from '~/composables/useShelfBookFlight'
import { abortBookFlightOnNavigation, type BookOpen } from '~/utils/bookSheet'
import { sheetPoolOf, type BookSheetLight } from '~/utils/bookSheetCompact'
import { layerFlightZ } from '~/utils/readerLayer'

const props = defineProps<{
  request: BookOpen
  open: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  afterLeave: []
  replaceKey: [key: string]
}>()

const { t } = useI18n()

/** The request the body shows; kept through the leave, cleared only after the leave settles. */
const current = shallowRef<BookOpen>(props.request)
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

interface SheetBodyHost extends BookDetailHost {
  bookId?: string | null
  volumeData?: ShelfVolumeData | null
}

const body = useTemplateRef<SheetBodyHost>('body')
const bodyEl = ref<HTMLElement | null>(null)
const headerEl = ref<HTMLElement | null>(null)
const coverLight = ref<BookSheetLight | null>(null)
const depth = useModalDepth()
const ownDepth = ref(depth.value + 1)

/**
 * The measured shelf flight (M2): conditional enter/leave hooks on the base
 * sheet, the live 3D volume switch in the body hero, and a 2D short fade for
 * every fallback. Ordinary 2D origins keep the base sheet's own rise/leave.
 */
const shelfMotion = computed(() => usesShelfFlightMotion(current.value))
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
    if (key && before && key !== before) abortFlight('edition-changed')
  },
)
useBookSheetScrollReset({
  id: () => current.value?.id,
  root: () => bodyEl.value,
  onTargetChanged: () => abortFlight('target-changed'),
})
/** A real router navigation aborts the flight before the base sheet's route close takes its 2D fade. */
const stopNavigationAbort = abortBookFlightOnNavigation(useRouter(), abortFlight)
const session = useSessionStore()
watch(
  () => session.member?.id ?? null,
  (id, before) => {
    if (id !== before) abortFlight('logout')
  },
  { flush: 'sync' },
)
/** A layer above this Book host (a child sheet, confirm or reader) still shown: edition change waits only for these. */
const layersAbove = computed(() => depth.value > ownDepth.value)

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

/** Only one title is on stage at a time: the compact bar's when compact, the hero's at rest. */
let compactPrimed = false
type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => Promise<void> | void) => { finished: Promise<void> }
}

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

/** Morph the hero title into the compact bar through the browser's View Transition API, where available. */
function morphHeaderTitle() {
  if (!compactPrimed || !props.open || !sheetOpen.value || typeof document === 'undefined') return
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const doc = document as ViewTransitionDocument
  if (typeof doc.startViewTransition !== 'function') return
  measureHeaderTitle()
  try {
    const transition = doc.startViewTransition(async () => {
      await nextTick()
    })
    void transition.finished.catch(() => undefined)
  } catch {}
}
watch(compactHeader, morphHeaderTitle, { flush: 'sync' })

function onReady(elements: { panel: HTMLElement; body: HTMLElement; header: HTMLElement }) {
  bodyEl.value = elements.body
  headerEl.value = elements.header
  ownDepth.value = depth.value
  void nextTick(() => {
    evaluateCompact()
    measureHeaderTitle()
    compactPrimed = true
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
    size="full"
    :layer-href="current.href"
    :enter="shelfMotion ? onSheetEnter : undefined"
    :leave="shelfMotion ? onSheetLeave : undefined"
    @ready="onReady"
    @after-leave="onAfterLeave"
  >
    <template #title>{{ title || t('common.sheet') }}</template>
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
    >
      <div class="book-sheet-measure relative">
        <BookDetailBody
          ref="body"
          :key="current.id"
          :page-key="current.key"
          :with-member="current.withMember ?? null"
          frame="sheet"
          :scroll-root="bodyEl"
          :layers-above="layersAbove"
          :volume="volumeHero"
          @volume-face="onVolumeFace"
          @replace-key="onReplaceKey"
          @removed="close"
          @title-change="title = $event"
          @anchors="onAnchorsChanged"
          @cover-light="coverLight = $event"
        />
      </div>
    </div>
  </UiSheet>
</template>

<style>
/* UiSheet still owns lift, drag, focus, history and the only scroller. Clip at
   the moving panel, not the inner measure: the atmosphere runs edge to edge. */
[data-testid='book.sheet.scrim'] {
  background: color-mix(in srgb, var(--color-surface-stage) 36%, var(--color-scrim));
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
  scroll-padding-top: calc(var(--book-controls) + var(--spacing-ms));
}
/* Keep the standard fixed controls in their sibling, but float them above
   the scrolling artwork. No new hit plane over the hero. */
[data-testid='book.sheet.header'] {
  position: absolute;
  inset: 0 0 auto;
  z-index: 1;
  padding: var(--spacing-md) calc(var(--spacing-md) + var(--safe-area-right, 0px)) var(--spacing-bar) calc(var(--spacing-md) + var(--safe-area-left, 0px));
  transition: background-color var(--duration-standard) var(--ease-standard);
}
[data-testid='book.sheet.header'][data-tone='glass'] {
  background: transparent;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
/* Compact: a soft iOS scroll-edge veil, never an opaque slab. The tint follows
   the theme glass and the Glass setting, then the mask fades both the tint and
   the blur down past the bar into the scrolling content. The header keeps only
   its own controls' glass faces and the truncated title. */
[data-testid='book.sheet.header'][data-compact] {
  --book-compact-veil: color-mix(in srgb, var(--color-surface-sheet) var(--glass-solid, 0%), var(--color-glass));
  background: transparent;
  box-shadow: none;
}
[data-testid='book.sheet.header'][data-compact]::before {
  position: absolute;
  inset: 0 0 calc(-1 * var(--spacing-lg));
  z-index: -1;
  background: linear-gradient(to bottom, var(--book-compact-veil) 0%, var(--book-compact-veil) 48%, transparent 100%);
  -webkit-backdrop-filter: blur(var(--blur-chrome));
  backdrop-filter: blur(var(--blur-chrome));
  -webkit-mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 56%, transparent 100%);
  mask-image: linear-gradient(to bottom, var(--color-ink) 0%, var(--color-ink) 56%, transparent 100%);
  content: '';
  pointer-events: none;
}
[data-testid='book.sheet.header'][data-compact] .rule[aria-hidden='true'] {
  display: none;
}
[data-testid='book.sheet.header'] > span:first-child {
  top: var(--spacing-sm);
  height: var(--spacing-xs);
}
[data-testid='book.sheet.header'] .round {
  width: var(--size-touch);
  height: var(--size-touch);
}
[data-testid='book.sheet.header'] svg {
  width: var(--spacing-lg);
  height: var(--spacing-lg);
}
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
  transition: opacity var(--duration-standard) var(--ease-standard);
}
[data-testid='book.sheet.header']:not([data-compact]) h2 {
  opacity: 0;
}
[data-testid='book.sheet.header'][data-compact] h2 {
  opacity: 1;
}
/* The hero title leaves the hero and becomes the compact bar title through
   the browser's View Transition API; only the title on stage owns the name. */
[data-testid='book.sheet.header'][data-compact] h2,
section.sheet[data-testid='book.sheet']:not([data-compact]) .sheet-hero-title {
  view-transition-name: book-title;
}
::view-transition-group(book-title) {
  animation-duration: var(--duration-standard);
  animation-timing-function: var(--ease-sheet);
}
::view-transition-old(book-title),
::view-transition-new(book-title) {
  height: 100%;
  object-fit: contain;
}
.book-sheet-surface {
  --book-card-fill: var(--color-surface-raised);
  --book-card-edge: var(--color-hairline);
  min-height: 100%;
  padding: var(--book-controls) var(--safe-area-right, 0px) calc(var(--spacing-xxl) + var(--safe-area-bottom, 0px) + var(--viewport-pan, 0px)) var(--safe-area-left, 0px);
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

/* The sheet supplies a common card frame; each section owns its contents. */
.book-sheet-measure [data-testid='book.actionPair'] {
  padding: var(--spacing-md) var(--spacing-ml) 0;
}
.book-sheet-measure [data-testid='book.actionPair'] > div,
.book-sheet-measure [data-testid='book.collections'],
.book-sheet-measure [data-testid='book.readers'] section,
.book-sheet-measure [data-testid='book.authorMore'] {
  border-radius: var(--radius-lg);
  background: var(--book-card-fill);
  box-shadow: var(--shadow-raised), inset 0 0 0 var(--stroke-hairline) var(--book-card-edge);
}
.book-sheet-measure [data-testid='book.collections'] {
  margin: var(--spacing-md) var(--spacing-ml) 0;
}
.book-sheet-measure [data-testid='book.readers'] section,
.book-sheet-measure [data-testid='book.authorMore'],
.book-sheet-measure [data-testid='book.readingLog'] section,
.book-sheet-measure [data-testid='history'] {
  margin: var(--spacing-md) var(--spacing-ml) 0;
  padding: var(--spacing-ml) var(--spacing-sheet-card);
}
.book-sheet-measure [data-testid='book.readingLog'] section,
.book-sheet-measure [data-testid='history'] {
  border-radius: var(--radius-lg);
  background: var(--color-fill);
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--book-card-edge);
}
@media (prefers-reduced-transparency: reduce) {
  [data-testid='book.sheet.header'][data-compact]::before {
    background: linear-gradient(to bottom, var(--color-surface-sheet) 0%, var(--color-surface-sheet) 48%, transparent 100%);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  [data-testid='book.sheet.header'],
  [data-testid='book.sheet.header'] h2 {
    transition: none;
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
</style>
