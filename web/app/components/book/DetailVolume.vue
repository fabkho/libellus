<script setup lang="ts">
// The live 3D Book volume of the Book detail sheet (docs/plans/
// book-detail-sheet-implementation.md, M1 volume): front cover, spine, page
// edge and back, built in CSS 3D with no WebGL, no Three, no Regal import and
// no second canvas. It is the sheet hero's live turn surface (M2 wires it into
// the measured flight); the row's measured pose comes from the R2 handle via
// utils/shelfBookFlight.ts.
//
// Faces are decoration (`aria-hidden`); the accessible control is one native
// button overlay whose name says what activation shows, with a polite live
// summary of the current face. A tap/click or Enter/Space flips, ArrowLeft and
// ArrowRight show that face; horizontal pointer drag turns the volume (clamped
// 0–180°) and vertical drag tilts it (clamped ±8°), settling to the midpoint/
// flick side over ~450 ms. A vertical scroll cancels the drag and returns to
// the committed face (pointercancel). Reduce Motion drops the 3D turn/tilt and
// swaps the face flat with a short fade; missing artwork falls back to cloth.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import {
  SHELF_FLIP_SETTLE_MS,
  createShelfFlipState,
  shelfFlipCancel,
  shelfFlipKey,
  shelfFlipMove,
  shelfFlipPress,
  shelfFlipRelease,
  shelfFlipSetReduced,
  shelfFlipSettleEnd,
  shelfFlipShowFace,
  shelfFlipToggle,
  shelfVolumeFlipLabelOf,
  shelfVolumeSummaryOf,
  type ShelfFlipPointer,
  type ShelfFlipState,
  type ShelfVolumeFace,
} from '~/utils/shelfBookFlight'

const props = defineProps<{
  title: string
  author?: string | null
  authors?: readonly string[] | null
  description?: string | null
  isbn13?: string | null
  /** Front cover artwork; a failed load falls back to the cloth face. */
  coverSrc?: string | null
  coverSrcset?: string | null
  /** CSS colour for the spine/page/back cloth (e.g. the Book's shelf colour). */
  cloth?: string | null
  /** Controlled face; when omitted the volume owns it. */
  face?: ShelfVolumeFace
  /** Force the flat reduced-motion face (otherwise `prefers-reduced-motion`). */
  reduced?: boolean
  /** Fully localised face summaries when the host has them, else the book.* keys. */
  summaryFront?: string | null
  summaryBack?: string | null
  /** Cover width; defaults to the sheet hero cover token. */
  width?: string
}>()

const emit = defineEmits<{
  'update:face': [face: ShelfVolumeFace]
  flip: [face: ShelfVolumeFace]
}>()

const { t } = useI18n()
const summaryId = useId()
const rootEl = ref<HTMLElement | null>(null)

function mediaPrefersReduced(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

let mediaQuery: MediaQueryList | null = null
const mediaReduced = ref(mediaPrefersReduced())
const reduced = computed(() => props.reduced ?? mediaReduced.value)

const flip = shallowRef<ShelfFlipState>(createShelfFlipState(props.face ?? 'front', reduced.value))
const coverFailed = ref(false)
let settleTimer: ReturnType<typeof setTimeout> | undefined
let suppressTimer: ReturnType<typeof setTimeout> | undefined
let suppressClick = false
let dragPointer: number | null = null
let dragWidth = 0

const authorLine = computed(() => {
  if (props.authors?.length) return props.authors.join(', ')
  return props.author || null
})

const showCover = computed(() => Boolean(props.coverSrc) && !coverFailed.value)

const label = computed(() =>
  shelfVolumeFlipLabelOf(flip.value.face, {
    showFront: t('book.coverFront'),
    showBack: t('book.coverBack'),
  }),
)

const summary = computed(() => {
  const front = props.summaryFront || t('shelf.detail.frontCover')
  const back =
    props.summaryBack ||
    t('book.backSummary', {
      title: props.title,
      author: authorLine.value ? t('book.backSummaryAuthor', { author: authorLine.value }) : '',
    })
  return shelfVolumeSummaryOf(flip.value.face, { front, back })
})

const volumeStyle = computed(() => ({
  '--volume-width': props.width ?? 'var(--book-sheet-cover, var(--size-cover-xl))',
  '--volume-cloth': props.cloth || 'var(--color-cloth2)',
  '--volume-turn': `${flip.value.turn}deg`,
  '--volume-tilt': `${flip.value.tilt}deg`,
}))

watch(
  () => props.coverSrc,
  () => {
    coverFailed.value = false
  },
)

watch(
  () => props.face,
  (next) => {
    if (!next || next === flip.value.face) return
    flip.value = shelfFlipShowFace(flip.value, next)
    scheduleSettle(flip.value)
  },
)

watch(reduced, () => {
  flip.value = shelfFlipSetReduced(flip.value, reduced.value)
  scheduleSettle(flip.value)
})

function clearSettleTimer() {
  if (settleTimer !== undefined) {
    clearTimeout(settleTimer)
    settleTimer = undefined
  }
}

function clearSuppressTimer() {
  if (suppressTimer !== undefined) {
    clearTimeout(suppressTimer)
    suppressTimer = undefined
  }
}

function scheduleSettle(state: ShelfFlipState) {
  clearSettleTimer()
  if (state.phase !== 'settling' || state.reduced) return
  settleTimer = setTimeout(() => {
    settleTimer = undefined
    flip.value = shelfFlipSettleEnd(flip.value)
  }, SHELF_FLIP_SETTLE_MS)
}

function commit(next: ShelfFlipState, notify = true) {
  const before = flip.value.face
  flip.value = next
  if (notify && next.face !== before) {
    emit('update:face', next.face)
    emit('flip', next.face)
  }
  scheduleSettle(next)
}

function suppressNextClick() {
  suppressClick = true
  clearSuppressTimer()
  suppressTimer = setTimeout(() => {
    suppressTimer = undefined
    suppressClick = false
  }, 0)
}

function onClick() {
  if (suppressClick) {
    suppressClick = false
    clearSuppressTimer()
    return
  }
  commit(shelfFlipToggle(flip.value))
}

function onKeydown(event: KeyboardEvent) {
  const next = shelfFlipKey(flip.value, event.key)
  if (!next.handled) return
  event.preventDefault()
  if (next.state !== flip.value) commit(next.state)
}

function onPointerDown(event: PointerEvent) {
  if (event.isPrimary === false) return
  if (event.pointerType === 'mouse' && event.button !== 0) return
  if (reduced.value || dragPointer !== null) return
  clearSettleTimer()
  dragPointer = event.pointerId
  dragWidth = rootEl.value?.getBoundingClientRect().width ?? 0
  const pointer: ShelfFlipPointer = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
  }
  flip.value = shelfFlipPress(flip.value, pointer)
}

function onPointerMove(event: PointerEvent) {
  if (dragPointer === null || event.pointerId !== dragPointer) return
  const next = shelfFlipMove(
    flip.value,
    { pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp },
    dragWidth,
  )
  if (next !== flip.value) flip.value = next
}

function onPointerUp(event: PointerEvent) {
  if (dragPointer === null || event.pointerId !== dragPointer) return
  const result = shelfFlipRelease(flip.value, {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
  })
  dragPointer = null
  dragWidth = 0
  if (result.outcome === 'ignored') return
  commit(result.state)
  if (result.moved) suppressNextClick()
}

function onPointerCancel(event: PointerEvent) {
  if (dragPointer === null || event.pointerId !== dragPointer) return
  dragPointer = null
  dragWidth = 0
  const next = shelfFlipCancel(flip.value)
  if (next !== flip.value) commit(next)
}

function onTransitionEnd(event: TransitionEvent) {
  if (event.target !== event.currentTarget || event.propertyName !== 'transform') return
  if (flip.value.phase !== 'settling') return
  clearSettleTimer()
  flip.value = shelfFlipSettleEnd(flip.value)
}

function onMediaChange(event: MediaQueryListEvent) {
  mediaReduced.value = event.matches
}

onMounted(() => {
  if (typeof window === 'undefined') return
  if (typeof window.matchMedia === 'function' && !mediaQuery) {
    mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    mediaReduced.value = mediaQuery.matches
    flip.value = shelfFlipSetReduced(flip.value, reduced.value)
    if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', onMediaChange)
    else mediaQuery.addListener?.(onMediaChange)
  }
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('pointerup', onPointerUp, { passive: true })
  window.addEventListener('pointercancel', onPointerCancel, { passive: true })
})

onBeforeUnmount(() => {
  clearSettleTimer()
  clearSuppressTimer()
  suppressClick = false
  dragPointer = null
  if (mediaQuery) {
    if (typeof mediaQuery.removeEventListener === 'function') mediaQuery.removeEventListener('change', onMediaChange)
    else mediaQuery.removeListener?.(onMediaChange)
    mediaQuery = null
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
  }
  flip.value = shelfFlipCancel(flip.value)
})
</script>

<template>
  <div
    ref="rootEl"
    class="detail-volume"
    :style="volumeStyle"
    :data-face="flip.face"
    :data-phase="flip.phase"
    :data-reduced="reduced ? '' : undefined"
    data-testid="book.volume"
    data-no-swipe
    @keydown="onKeydown"
    @pointerdown="onPointerDown"
    @contextmenu.prevent
    @dragstart.prevent
  >
    <div
      class="detail-volume__stage"
      aria-hidden="true"
    >
      <div
        class="detail-volume__book"
        @transitionend="onTransitionEnd"
      >
        <div
          class="detail-volume__face detail-volume__front"
          data-testid="book.volume.front"
        >
          <slot name="front">
            <img
              v-if="showCover"
              class="detail-volume__art"
              :src="coverSrc"
              :srcset="coverSrcset || undefined"
              alt=""
              draggable="false"
              decoding="async"
              @error="coverFailed = true"
            >
            <div
              v-else
              class="detail-volume__cloth detail-volume__cloth--front"
              data-testid="book.volume.cloth"
            >
              <span class="book-title text-caption text-balance">{{ title }}</span>
              <span
                v-if="authorLine"
                class="figures text-meta"
              >{{ authorLine }}</span>
            </div>
          </slot>
        </div>
        <div
          class="detail-volume__face detail-volume__spine"
          data-testid="book.volume.spine"
        >
          <slot name="spine">
            <span
              v-if="title"
              class="detail-volume__spine-title book-title"
            >{{ title }}</span>
          </slot>
        </div>
        <div
          class="detail-volume__face detail-volume__pageEdge"
          data-testid="book.volume.pageEdge"
        >
          <slot name="pageEdge" />
        </div>
        <div
          class="detail-volume__face detail-volume__back"
          data-testid="book.volume.back"
        >
          <slot name="back">
            <div class="detail-volume__cloth detail-volume__cloth--back">
              <p class="book-title text-caption text-balance">
                {{ title }}
              </p>
              <p
                v-if="authorLine"
                class="figures text-meta"
              >
                {{ authorLine }}
              </p>
              <p
                v-if="description"
                class="detail-volume__blurb text-footnote"
              >
                {{ description }}
              </p>
              <p
                v-if="isbn13"
                class="figures text-meta"
              >
                {{ t('book.backSummaryIsbn', { isbn: isbn13 }) }}
              </p>
            </div>
          </slot>
        </div>
      </div>
    </div>
    <button
      type="button"
      class="detail-volume__button"
      :aria-label="label"
      :aria-describedby="summaryId"
      data-testid="book.volume.flip"
      @click="onClick"
    />
    <p
      :id="summaryId"
      class="sr-only"
      role="status"
      aria-live="polite"
      data-testid="book.volume.summary"
    >
      {{ summary }}
    </p>
  </div>
</template>

<style scoped>
.detail-volume {
  --volume-thickness: calc(var(--volume-width) * .14);
  position: relative;
  display: block;
  flex-shrink: 0;
  width: var(--volume-width, var(--book-sheet-cover, var(--size-cover-xl)));
  perspective: calc(var(--volume-width) * 5.6);
  touch-action: pan-y pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

.detail-volume__stage {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  transform-style: preserve-3d;
}

.detail-volume__book {
  position: absolute;
  inset: 0;
  transform-style: preserve-3d;
  transform: rotateX(var(--volume-tilt, 0deg)) rotateY(var(--volume-turn, 0deg));
  transition: transform var(--duration-gentle) var(--ease-standard);
}

.detail-volume[data-phase='dragging'] .detail-volume__book {
  transition: none;
}

.detail-volume__face {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: var(--radius-cover-lg);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.detail-volume__front {
  transform: translateZ(calc(var(--volume-thickness) / 2));
  background-color: var(--volume-cloth);
}

.detail-volume__back {
  transform: rotateY(180deg) translateZ(calc(var(--volume-thickness) / 2));
  background-color: var(--volume-cloth);
  color: var(--color-cloth-ink);
}

.detail-volume__spine,
.detail-volume__pageEdge {
  top: 50%;
  left: 50%;
  right: auto;
  bottom: auto;
  width: var(--volume-thickness);
  height: 100%;
  border-radius: var(--radius-cover-sm);
}

.detail-volume__spine {
  transform: translate(-50%, -50%) rotateY(-90deg) translateZ(calc(var(--volume-width, var(--book-sheet-cover, var(--size-cover-xl))) / 2));
  background-color: color-mix(in srgb, var(--volume-cloth) 78%, var(--color-ink));
  color: var(--color-cloth-ink);
  display: flex;
  align-items: center;
  justify-content: center;
}

.detail-volume__pageEdge {
  transform: translate(-50%, -50%) rotateY(90deg) translateZ(calc(var(--volume-width, var(--book-sheet-cover, var(--size-cover-xl))) / 2));
  background-color: var(--color-surface-raised);
  background-image: repeating-linear-gradient(
    to bottom,
    color-mix(in srgb, var(--color-ink-faint) 36%, transparent) 0 var(--stroke-hairline),
    transparent var(--stroke-hairline) var(--spacing-xxs)
  );
}

.detail-volume__spine-title {
  writing-mode: vertical-rl;
  max-height: 90%;
  overflow: hidden;
  font-size: var(--text-meta);
  line-height: var(--text-meta--line-height);
}

.detail-volume__art {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.detail-volume__cloth {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xxs);
  width: 100%;
  height: 100%;
  padding: var(--spacing-sm);
  color: var(--color-cloth-ink);
}

.detail-volume__cloth--front {
  align-items: center;
  justify-content: center;
  text-align: center;
}

.detail-volume__cloth--back {
  align-items: flex-start;
  justify-content: flex-start;
  text-align: left;
}

.detail-volume__blurb {
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-cloth-ink);
  opacity: 0.86;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 6;
}

.detail-volume__button {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-cover-lg);
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
  cursor: pointer;
  touch-action: pan-y pinch-zoom;
}

.detail-volume__button:focus-visible {
  outline: var(--stroke-focus) solid var(--color-accent-ink);
  outline-offset: var(--spacing-xxs);
}

/* Reduce Motion: no 3D turn or tilt, the active face swaps flat over a short fade. */
.detail-volume[data-reduced] {
  perspective: none;
}

.detail-volume[data-reduced] .detail-volume__book {
  transform: none;
  transform-style: flat;
  transition: none;
}

.detail-volume[data-reduced] .detail-volume__spine,
.detail-volume[data-reduced] .detail-volume__pageEdge {
  display: none;
}

.detail-volume[data-reduced] .detail-volume__front,
.detail-volume[data-reduced] .detail-volume__back {
  transform: none;
  transition: opacity var(--duration-quick) var(--ease-standard);
}

.detail-volume[data-reduced][data-face='front'] .detail-volume__back,
.detail-volume[data-reduced][data-face='back'] .detail-volume__front {
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .detail-volume__book {
    transition: none;
  }
}
</style>
