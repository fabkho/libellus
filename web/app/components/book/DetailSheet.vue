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
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { BookDetailHost } from '~/composables/useBookDetailContent'
import { useBookSheetCompact } from '~/composables/useBookSheetCompact'
import { useOpenOnMount } from '~/composables/useOpenOnMount'
import type { BookOpen } from '~/utils/bookSheet'
import type { BookSheetLight } from '~/utils/bookSheetCompact'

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

const body = useTemplateRef<BookDetailHost>('body')
const bodyEl = ref<HTMLElement | null>(null)
const headerEl = ref<HTMLElement | null>(null)
const panelEl = ref<HTMLElement | null>(null)
const coverLight = ref<BookSheetLight | null>(null)
const depth = useModalDepth()
const ownDepth = ref(depth.value + 1)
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
  } else {
    panel.style.removeProperty('--book-sheet-jacket')
    panel.style.removeProperty('--book-sheet-light')
  }
}

const surfaceStyle = computed(() => {
  const light = coverLight.value
  if (!light) return undefined
  return {
    '--book-sheet-jacket': light.jacket,
    '--book-sheet-light': light.light,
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
  panelEl.value = null
  bodyEl.value = null
  headerEl.value = null
  coverLight.value = null
  emit('afterLeave')
}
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
  background-color: color-mix(in srgb, var(--book-sheet-jacket, var(--color-surface-sheet)) 44%, var(--color-surface-sheet));
}
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header']) {
  padding-left: calc(var(--spacing-ml) + var(--safe-area-left, 0px));
  padding-right: calc(var(--spacing-ml) + var(--safe-area-right, 0px));
}
:global(section.sheet[data-testid='book.sheet'] [data-testid='book.sheet.header'][data-tone='glass']) {
  background-color: color-mix(in srgb, var(--book-sheet-jacket, var(--color-surface-sheet)) 44%, var(--color-glass));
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
    radial-gradient(ellipse 290px 305px at 48% 144px, color-mix(in srgb, var(--book-sheet-light, transparent) 56%, transparent), transparent),
    linear-gradient(
      color-mix(in srgb, var(--book-sheet-jacket, transparent) 72%, var(--color-surface-sheet)),
      color-mix(in srgb, var(--book-sheet-jacket, transparent) 41%, var(--color-surface-sheet)) 355px,
      color-mix(in srgb, var(--book-sheet-jacket, transparent) 18%, var(--color-surface-sheet)) 627px,
      var(--color-surface-sheet) 950px
    );
}
/* On the light and sepia rooms the cover tint stays quieter so ink keeps its contrast. */
@media (prefers-color-scheme: light) {
  .book-sheet-surface.has-cover-light {
    background:
      radial-gradient(ellipse 290px 305px at 48% 144px, color-mix(in srgb, var(--book-sheet-light, transparent) 26%, transparent), transparent),
      linear-gradient(
        color-mix(in srgb, var(--book-sheet-jacket, transparent) 26%, var(--color-surface-sheet)),
        color-mix(in srgb, var(--book-sheet-jacket, transparent) 15%, var(--color-surface-sheet)) 355px,
        var(--color-surface-sheet) 627px
      );
  }
}
:global([data-theme='light'] .book-sheet-surface.has-cover-light),
:global([data-theme='sepia'] .book-sheet-surface.has-cover-light) {
  background:
    radial-gradient(ellipse 290px 305px at 48% 144px, color-mix(in srgb, var(--book-sheet-light, transparent) 26%, transparent), transparent),
    linear-gradient(
      color-mix(in srgb, var(--book-sheet-jacket, transparent) 26%, var(--color-surface-sheet)),
      color-mix(in srgb, var(--book-sheet-jacket, transparent) 15%, var(--color-surface-sheet)) 355px,
      var(--color-surface-sheet) 627px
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
