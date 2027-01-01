<script setup lang="ts">
// The 2:3 portrait crop step for a Collection cover (after a picture is picked): the picture under
// the frame moved by finger or mouse, pinched, wheeled, zoomed by the slider and its − / +, and by
// keys (arrows move, + and − zoom). The frame is the exact crop; the sheet's action saves it.
import { COLLECTION_COVER_MAX_ZOOM, type CoverRect } from '~/data/collectionCover'
import { useCollectionCoverCrop } from '~/composables/useCollectionCoverCrop'

const props = defineProps<{ image: HTMLImageElement }>()
const { t } = useI18n()

const ZOOM_STEP = 0.25
const PAN_STEP = 16

const stage = useTemplateRef<HTMLElement>('stage')
const side = ref(0)
const crop = useCollectionCoverCrop(() => Math.max(1, side.value))
let observer: ResizeObserver | undefined

const size = { width: props.image.naturalWidth, height: props.image.naturalHeight }
watch(stage, (element, _, onCleanup) => {
  if (!element) return
  side.value = element.clientWidth
  crop.open(size)
  observer = new ResizeObserver(([entry]) => {
    const next = entry?.contentRect.width ?? 0
    if (side.value <= 0 && next > 0) crop.open(size)
    else crop.resize(side.value, next)
    side.value = next
  })
  observer.observe(element)
  onCleanup(() => observer?.disconnect())
})

const frameStyle = computed(() => ({ width: `${crop.frame.value.width}px`, height: `${crop.frame.value.height}px` }))
const placement = computed(() => (side.value ? crop.placement() : null))
const zoom = computed({
  get: () => crop.state.zoom,
  set: (value: number) => {
    if (Number.isFinite(Number(value))) crop.setZoom(Number(value))
  },
})
const zoomPercent = computed(() => `${Math.round(zoom.value * 100)} %`)

/** Arrows move the picture under the frame (Shift, four times as far), + and − zoom. */
function onFrameKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const step = event.shiftKey ? PAN_STEP * 4 : PAN_STEP
  const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
  const move = moves[event.key]
  if (move) crop.nudge(move[0], move[1])
  else if (event.key === '+' || event.key === '=') zoom.value = zoom.value + ZOOM_STEP
  else if (event.key === '-' || event.key === '_') zoom.value = zoom.value - ZOOM_STEP
  else return
  event.preventDefault()
}

defineExpose({ rect: (): CoverRect | null => crop.rect() })
const hintId = useId()
</script>

<template>
  <div class="flex flex-col items-center gap-md pb-sm">
    <div
      ref="stage"
      class="stage relative flex justify-center"
    >
      <div
        class="frame relative touch-none overflow-hidden rounded-md bg-fill select-none"
        :style="frameStyle"
        tabindex="0"
        role="group"
        :aria-label="t('collectionCover.area')"
        :aria-describedby="hintId"
        data-no-swipe
        data-testid="coverSheet.area"
        @pointerdown="crop.onPointerDown"
        @pointermove="crop.onPointerMove"
        @pointerup="crop.onPointerUp"
        @pointercancel="crop.onPointerUp"
        @wheel="crop.onWheel"
        @keydown="onFrameKey"
      >
        <img
          v-if="image && placement"
          :src="image.src"
          alt=""
          draggable="false"
          class="pointer-events-none absolute top-0 left-0 max-w-none origin-top-left"
          :style="{ width: `${placement.width}px`, height: `${placement.height}px`, transform: `translate(${placement.x}px, ${placement.y}px)` }"
          data-testid="coverSheet.picture"
        >
        <svg
          class="pointer-events-none absolute inset-0 size-full"
          viewBox="0 0 60 90"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M20 0v90M40 0v90M0 30h60M0 60h60"
            class="stroke-hairline-strong"
            stroke-width="0.3"
            fill="none"
          />
        </svg>
        <span class="pointer-events-none absolute inset-0 rounded-md edge" />
      </div>
    </div>

    <div class="flex w-full items-center gap-xs text-ink-muted">
      <button
        type="button"
        class="flex size-(--size-touch) shrink-0 items-center justify-center rounded-pill hover:text-ink disabled:text-ink-ghost"
        :aria-label="t('collectionCover.zoomOut')"
        :disabled="zoom <= 1"
        data-testid="coverSheet.zoomOut"
        @click="zoom = zoom - ZOOM_STEP"
      >
        <UiIcon
          name="minus"
          :size="20"
        />
      </button>
      <input
        v-model.number="zoom"
        type="range"
        min="1"
        :max="COLLECTION_COVER_MAX_ZOOM"
        step="0.01"
        class="h-(--size-touch) min-w-0 flex-1 accent-accent"
        :aria-label="t('collectionCover.zoom')"
        :aria-valuetext="zoomPercent"
        data-testid="coverSheet.zoom"
      >
      <button
        type="button"
        class="flex size-(--size-touch) shrink-0 items-center justify-center rounded-pill hover:text-ink disabled:text-ink-ghost"
        :aria-label="t('collectionCover.zoomIn')"
        :disabled="zoom >= COLLECTION_COVER_MAX_ZOOM"
        data-testid="coverSheet.zoomIn"
        @click="zoom = zoom + ZOOM_STEP"
      >
        <UiIcon
          name="plus"
          :size="20"
        />
      </button>
    </div>
    <p
      :id="hintId"
      class="text-center text-footnote text-ink-faint"
    >
      {{ t('collectionCover.hint') }}
    </p>
  </div>
</template>

<style scoped>
/* As wide as the sheet, but portrait 2:3 and never so tall that the slider, hint and Save leave a short screen. */
.stage {
  width: min(100%, 38dvh);
}
</style>
