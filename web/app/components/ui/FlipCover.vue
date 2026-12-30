<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useId, useSlots } from 'vue'
import { clearSuppression, consumeClick, idleGesture, pressEnd, pressMove, pressStart, type CoverGesture } from '~/utils/coverFlip'
defineOptions({ inheritAttrs: false })

/**
 * The book hero's flip cover. The front slot holds the cover itself (a `UiCover` whose own
 * `tilt` prop leans the sheet through the base's `#layers/ui/app/utils/coverTilt.ts`, so
 * `stillCovers()` puts it flat before a flight measures the hero) and the back slot the
 * Book's drawn back; a tap/click or Enter/Space flips between them in 3D once `flippable`,
 * and a pointer drag across the cover never flips, its click suppressed. Reduce Motion lands
 * the flip at once (CSS); the lean is the base's (`mayLean`).
 *
 * The faces are decoration (`aria-hidden`); the accessible control is an empty native
 * `<button>` overlay with the accessible name and forwarded attributes. Its `pointer-events:
 * none` lets pointer gestures reach the `UiCover` tilt and this host; keyboard activation
 * (Enter/Space) fires the button's click, which bubbles to the host's toggle. An optional
 * `description` slot renders outside the button and is named by its `aria-describedby` while
 * the back is showing.
 *
 * The geometry matches the hero's 2:3 cover; the page owns whether a back exists at all
 * (loading, no Book yet), so a cover with no back or not yet flippable only shows the front.
 */
const props = withDefaults(
  defineProps<{
    /** Whether the back face is showing. */
    flipped?: boolean
    /** The control's accessible name: what activating it will show. */
    label: string
    /** Allow flipping; a cover without a back slot never flips. */
    flippable?: boolean
    /** The cover's width (the height follows the 2:3 book shape). */
    width?: string
  }>(),
  { flipped: false, flippable: false, width: 'var(--size-cover-xl)' },
)

const emit = defineEmits<{ 'update:flipped': [value: boolean] }>()

const slots = useSlots()
const descriptionId = useId()

const flippable = () => props.flippable && Boolean(slots.back)
const isFlipped = () => Boolean(slots.back) && props.flipped
const describedBy = computed(() => (isFlipped() && slots.description ? descriptionId : undefined))

function toggle() {
  if (!flippable()) return
  emit('update:flipped', !isFlipped())
}

let gesture: CoverGesture = idleGesture()
let suppressTimer: ReturnType<typeof setTimeout> | undefined

function scheduleClear(pointerId: number) {
  if (suppressTimer !== undefined) clearTimeout(suppressTimer)
  suppressTimer = setTimeout(() => {
    suppressTimer = undefined
    gesture = clearSuppression(gesture, pointerId)
  }, 0)
}

function onPointerDown(event: PointerEvent) {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  gesture = pressStart(gesture, event.pointerId, event.clientX, event.clientY)
}

function onPointerMove(event: PointerEvent) {
  gesture = pressMove(gesture, event.pointerId, event.clientX, event.clientY)
}

function endPress(event: PointerEvent, cancelled: boolean) {
  const ended = pressEnd(gesture, event.pointerId, cancelled)
  gesture = ended.gesture
  if (ended.suppressClick) scheduleClear(event.pointerId)
}

function onWindowUp(event: PointerEvent) {
  endPress(event, false)
}

function onWindowCancel(event: PointerEvent) {
  endPress(event, true)
}

function onClick(event: MouseEvent) {
  const pointerId = 'pointerId' in event ? (event as PointerEvent).pointerId : undefined
  const clicked = consumeClick(gesture, pointerId)
  gesture = clicked.gesture
  if (clicked.suppressed) return
  toggle()
}


onMounted(() => {
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('pointerup', onWindowUp, { passive: true })
  window.addEventListener('pointercancel', onWindowCancel, { passive: true })
})

onBeforeUnmount(() => {
  if (suppressTimer !== undefined) clearTimeout(suppressTimer)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onWindowUp)
  window.removeEventListener('pointercancel', onWindowCancel)
})
</script>

<template>
  <div
    class="flip-cover-host"
    :style="{ width: props.width }"
    :data-flippable="flippable() ? '' : undefined"
    @click="onClick"
    @pointerdown="onPointerDown"
    @contextmenu.prevent
    @dragstart.prevent
  >
    <div
      class="flip-cover"
      :data-flipped="isFlipped() ? '' : undefined"
      aria-hidden="true"
    >
      <div class="flip-cover__tilt">
        <div class="flip-cover__turner">
          <div class="flip-cover__face flip-cover__face--front">
            <slot />
          </div>
          <div
            v-if="$slots.back"
            class="flip-cover__face flip-cover__face--back"
            :aria-hidden="!isFlipped()"
          >
            <slot name="back" />
          </div>
        </div>
      </div>
    </div>
    <button
      type="button"
      class="flip-cover__button"
      v-bind="$attrs"
      :disabled="!flippable()"
      :aria-label="label"
      :aria-describedby="describedBy"
    />
    <slot
      :id="descriptionId"
      name="description"
    />
  </div>
</template>

<style scoped>
.flip-cover-host {
  position: relative;
  display: block;
  flex-shrink: 0;
}

.flip-cover-host[data-flippable] {
  cursor: pointer;
}

.flip-cover {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 2 / 3;
  perspective: 900px;
  touch-action: pan-y pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

.flip-cover__button {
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
  pointer-events: none;
  outline: none;
}

.flip-cover__button:focus-visible {
  outline: var(--stroke-focus) solid var(--color-accent-ink);
  outline-offset: 2px;
  border-radius: var(--radius-cover-lg);
}

.flip-cover__tilt {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
}

.flip-cover__turner {
  position: absolute;
  inset: 0;
  transform-style: preserve-3d;
  transform: rotateY(var(--flip-angle, 0deg));
  transition: transform var(--duration-standard) var(--ease-standard);
}

.flip-cover[data-flipped] .flip-cover__turner {
  --flip-angle: 180deg;
}

.flip-cover__face {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-cover-lg);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

/* The front lets UiCover's lamp halo spill out; the back clips its canvas to the card. */
.flip-cover__face--front {
  overflow: visible;
}

.flip-cover__face--back {
  overflow: hidden;
  transform: rotateY(180deg);
}

@media (prefers-reduced-motion: reduce) {
  .flip-cover__turner {
    transition: none;
  }
}
</style>
