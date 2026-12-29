<script setup lang="ts">
// The Book detail sheet (docs/plans/book-detail-sheet-implementation.md, N1
// host, V1 cover-light): full-height `UiSheet` host for the shared
// `BookDetailBody`, mounted lazily by the shell controller
// (composables/useBookDetail.ts, layouts/tabs.vue). V1 adds the 2D Cover light
// shell: the cover-derived atmosphere behind the hero, the glass header at rest
// turning opaque and compact once the hero title has cleared the bar (the
// sentinel observer), the raised reading/About cards and quiet activity cards.
// No 3D flight/M2, no horizontal pager/listeners, no nested reader extraction
// (L1) and no rollout change.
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
import type { BookSheetLight } from '~/utils/bookSheetCompact'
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
const panelEl = ref<HTMLElement | null>(null)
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

function applyPanelLight() {
  const panel = panelEl.value
  if (!panel) return
  const light = coverLight.value
  if (light) {
    panel.style.setProperty('--book-sheet-jacket', light.jacket)
    panel.style.setProperty('--book-sheet-light', light.light)
    panel.style.setProperty('--book-sheet-jacket-quiet', light.jacketQuiet)
    panel.style.setProperty('--book-sheet-light-quiet', light.lightQuiet)
  } else {
    panel.style.removeProperty('--book-sheet-jacket')
    panel.style.removeProperty('--book-sheet-light')
    panel.style.removeProperty('--book-sheet-jacket-quiet')
    panel.style.removeProperty('--book-sheet-light-quiet')
  }
}

const surfaceStyle = computed(() => {
  const light = coverLight.value
  if (!light) return undefined
  return {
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
  applyPanelLight()
  void nextTick(evaluateCompact)
}

function onAnchorsChanged() {
  void nextTick(evaluateCompact)
}

watch([panelEl, coverLight], applyPanelLight, { flush: 'post' })
watch([bodyEl, title], () => {
  void nextTick(evaluateCompact)
}, { flush: 'post' })
watch(
  () => props.open,
  (value) => {
    if (value) void nextTick(evaluateCompact)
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
  panelEl.value = null
  bodyEl.value = null
  headerEl.value = null
  coverLight.value = null
  emit('afterLeave')
}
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
  </UiSheet>
</template>

<style scoped>
/* ------------------------------------------------------------------ shell
   The sheet is edge to edge (no side gutters or peeks); the inner reading column
   stops at the app's max-content token, and the safe area / visual-viewport pan
   is padding inside the one scroll container's last item. */
:global(section.sheet[data-testid='book.sheet']) {
  max-width: none;
  padding-bottom: 0;
  background-color: color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, var(--color-surface-sheet))) 44%, var(--color-surface-sheet));
}
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header']) {
  padding-left: calc(var(--spacing-ml) + var(--safe-area-left, 0px));
  padding-right: calc(var(--spacing-ml) + var(--safe-area-right, 0px));
}
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'][data-tone='glass']) {
  background-color: color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, var(--color-surface-sheet))) 72%, color-mix(in srgb, var(--color-surface-sheet) var(--glass-solid, 0%), var(--color-glass)));
}
/* The title lives in the header for its name from first paint; at rest it is
   held invisible in the centre column so close stays left and actions right,
   and only a compact bar shows the one-line title after the hero cleared it. */
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header']:not([data-compact]) h2) {
  opacity: 0;
}
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'][data-compact] h2) {
  opacity: 1;
}
/* The compact title is screen-centred in the header row (equal room from
   either edge, clear of close and the actions) and keeps the book-title serif
   of the hero, like the mock's mini-title. */
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'] > div) {
  justify-content: space-between;
}
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'] h2) {
  position: absolute;
  top: 50%;
  left: 50%;
  max-width: calc(100% - (var(--size-touch) * 3 + var(--spacing-sm) * 2));
  transform: translate(-50%, -50%);
  font-family: var(--book-title-font, var(--font-serif));
  font-weight: var(--font-weight-medium);
  font-optical-sizing: auto;
  letter-spacing: var(--text-book-title--letter-spacing);
}
:global(section.sheet[data-testid='book.sheet'] [data-sheet-body]) {
  padding-top: 0;
  padding-right: var(--safe-area-right, 0px);
  padding-bottom: 0;
  padding-left: var(--safe-area-left, 0px);
  overflow-x: hidden;
  overscroll-behavior: contain;
  scroll-padding-top: calc(var(--size-touch) + var(--spacing-md));
}

.book-sheet-surface {
  width: 100%;
  max-width: var(--size-max-content);
  min-height: 100%;
  margin-inline: auto;
  padding-bottom: calc(var(--spacing-xxl) + var(--safe-area-bottom, 0px) + var(--viewport-pan, 0px));
  background: var(--color-surface-sheet);
}
.book-sheet-surface.has-cover-light {
  background:
    radial-gradient(ellipse var(--size-sheet-glow-width) var(--size-sheet-glow-height) at 48% var(--size-sheet-glow-top), color-mix(in srgb, var(--book-sheet-active-light, var(--book-sheet-light, transparent)) 56%, transparent), transparent),
    linear-gradient(
      color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, transparent)) 72%, var(--color-surface-sheet)),
      color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, transparent)) 41%, var(--color-surface-sheet)) var(--size-sheet-tint-fade),
      color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, transparent)) 18%, var(--color-surface-sheet)) var(--size-sheet-tint-clear),
      var(--color-surface-sheet) var(--size-sheet-tint-end)
    );
}
/* The light and sepia rooms keep the cover tint quieter so ink keeps its
   contrast. Mirror the token cascade exactly: dark is the base, an unthemed
   OS-light root and explicit light/sepia rooms switch to the quiet cover tones
   and ratios. */
@media (prefers-color-scheme: light) {
  :global(:root:not([data-theme]) section.sheet[data-testid='book.sheet']) {
    --book-sheet-active-jacket: var(--book-sheet-jacket-quiet, var(--color-surface-sheet));
    --book-sheet-active-light: var(--book-sheet-light-quiet, transparent);
  }
  :global(:root:not([data-theme]) .book-sheet-surface.has-cover-light) {
    background:
      radial-gradient(ellipse var(--size-sheet-glow-width) var(--size-sheet-glow-height) at 48% var(--size-sheet-glow-top), color-mix(in srgb, var(--book-sheet-active-light, var(--book-sheet-light, transparent)) 26%, transparent), transparent),
      linear-gradient(
        color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, transparent)) 26%, var(--color-surface-sheet)),
        color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, transparent)) 15%, var(--color-surface-sheet)) var(--size-sheet-tint-fade),
        var(--color-surface-sheet) var(--size-sheet-tint-clear)
      );
  }
}
:global([data-theme='light'] section.sheet[data-testid='book.sheet']),
:global([data-theme='sepia'] section.sheet[data-testid='book.sheet']) {
  --book-sheet-active-jacket: var(--book-sheet-jacket-quiet, var(--color-surface-sheet));
  --book-sheet-active-light: var(--book-sheet-light-quiet, transparent);
}
:global([data-theme='light'] .book-sheet-surface.has-cover-light),
:global([data-theme='sepia'] .book-sheet-surface.has-cover-light) {
  background:
    radial-gradient(ellipse var(--size-sheet-glow-width) var(--size-sheet-glow-height) at 48% var(--size-sheet-glow-top), color-mix(in srgb, var(--book-sheet-active-light, var(--book-sheet-light, transparent)) 26%, transparent), transparent),
    linear-gradient(
      color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, transparent)) 26%, var(--color-surface-sheet)),
      color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, transparent)) 15%, var(--color-surface-sheet)) var(--size-sheet-tint-fade),
      var(--color-surface-sheet) var(--size-sheet-tint-clear)
    );
}

/* --------------------------------------------------------- reused sections
   Sections not owned here keep their own markup and ids; in the sheet frame
   they become tokenized cards. The reading/About cards are styled in their
   owners. The pair, Collections, activity and discovery rows are quiet, with
   the activity lowest in the hierarchy (flat fill, hairline, no raised shadow). */
.book-sheet-surface :deep([data-testid='book.actionPair']) {
  padding: var(--spacing-md) var(--spacing-ml) 0;
}
.book-sheet-surface :deep([data-testid='book.actionPair'] > div) {
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: var(--color-surface-raised);
  box-shadow:
    var(--shadow-raised),
    inset 0 0 0 var(--stroke-hairline) var(--color-hairline);
}
.book-sheet-surface :deep([data-testid='book.collections']) {
  margin: var(--spacing-md) var(--spacing-ml) 0;
  padding: var(--spacing-md);
  border-radius: var(--radius-lg);
  background: var(--color-surface-raised);
  box-shadow:
    var(--shadow-raised),
    inset 0 0 0 var(--stroke-hairline) var(--color-hairline);
}
.book-sheet-surface :deep([data-testid='book.readingLog'] section),
.book-sheet-surface :deep([data-testid='history']) {
  margin: var(--spacing-md) var(--spacing-ml) 0;
  padding: var(--spacing-md);
  border-radius: var(--radius-md);
  background: var(--color-fill);
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline);
}
.book-sheet-surface :deep([data-testid='book.readers'] section),
.book-sheet-surface :deep([data-testid='book.authorMore']) {
  margin: var(--spacing-md) var(--spacing-ml) 0;
  padding: var(--spacing-md);
  border-radius: var(--radius-lg);
  background: var(--color-surface-raised);
  box-shadow:
    var(--shadow-raised),
    inset 0 0 0 var(--stroke-hairline) var(--color-hairline);
}
.book-sheet-surface :deep([data-testid='book.missing']) {
  padding-bottom: calc(var(--spacing-xxl) + var(--safe-area-bottom, 0px));
}
</style>

<style>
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
.shelf-flight-volume {
  --volume-thickness: var(--spacing-sm);
  position: relative;
  width: 100%;
  height: 100%;
  perspective: 900px;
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
