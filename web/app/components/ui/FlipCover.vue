<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useSlots, type CSSProperties } from 'vue'

/**
 * The book hero's flip cover. The front slot holds the cover itself and the back slot the
 * Book's drawn back; a tap/click or Enter/Space flips between them in 3D once `flippable`,
 * while the pointer or a dragging finger leans the cover a little with a quiet glare and
 * shadow. Reduce Motion lands the flip at once and draws no lean, glare or shadow.
 *
 * The geometry matches the hero's 2:3 cover; the page owns whether a back exists at all
 * (loading, no Book yet), so a cover with no back or not yet flippable only leans.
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
const root = ref<HTMLElement | null>(null)
const reduced = ref(false)
const engaged = ref(false)
const tilt = ref({ x: 0, y: 0 })

const MAX_TILT_DEG = 8
const DRAG_THRESHOLD = 6

const flippable = () => props.flippable && Boolean(slots.back)
const isFlipped = () => Boolean(slots.back) && props.flipped

function toggle() {
  if (!flippable()) return
  emit('update:flipped', !isFlipped())
}

let press: { id: number; x: number; y: number; moved: boolean } | null = null
let muteClick = false
let media: MediaQueryList | null = null

function resetTilt() {
  tilt.value = { x: 0, y: 0 }
  engaged.value = false
}

function pointTilt(event: PointerEvent) {
  const element = root.value
  if (!element) return
  const box = element.getBoundingClientRect()
  if (!box.width || !box.height) return
  const across = Math.max(-1, Math.min(1, ((event.clientX - box.left) / box.width) * 2 - 1))
  const down = Math.max(-1, Math.min(1, ((event.clientY - box.top) / box.height) * 2 - 1))
  tilt.value = { x: across, y: down }
}

function onPointerEnter(event: PointerEvent) {
  if (event.pointerType === 'touch' || reduced.value) return
  engaged.value = true
  pointTilt(event)
}

function onPointerMove(event: PointerEvent) {
  if (reduced.value) return
  if (press && press.id === event.pointerId) {
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_THRESHOLD) press.moved = true
    engaged.value = true
    pointTilt(event)
    return
  }
  if (event.pointerType !== 'touch') {
    engaged.value = true
    pointTilt(event)
  }
}

function onPointerLeave(event: PointerEvent) {
  if (event.pointerType === 'touch' || press) return
  resetTilt()
}

function onPointerDown(event: PointerEvent) {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  muteClick = false
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
  if (event.pointerType === 'touch' && !reduced.value) {
    engaged.value = true
    pointTilt(event)
  }
}

function endPress(event: PointerEvent, cancelled: boolean) {
  if (!press || press.id !== event.pointerId) return
  const moved = press.moved
  press = null
  if (cancelled) {
    muteClick = false
    resetTilt()
    return
  }
  if (event.pointerType === 'touch') {
    muteClick = moved
    resetTilt()
    return
  }
  if (moved) muteClick = true
}

function onWindowUp(event: PointerEvent) {
  endPress(event, false)
}

function onWindowCancel(event: PointerEvent) {
  endPress(event, true)
}

function onClick() {
  if (muteClick) {
    muteClick = false
    return
  }
  toggle()
}

function onKeydown(event: KeyboardEvent) {
  if (!flippable() || event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
  event.preventDefault()
  if (event.repeat) return
  toggle()
}

function onMotionChange() {
  reduced.value = media?.matches ?? false
  if (reduced.value) resetTilt()
}

onMounted(() => {
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  onMotionChange()
  media.addEventListener('change', onMotionChange)
  window.addEventListener('pointerup', onWindowUp, { passive: true })
  window.addEventListener('pointercancel', onWindowCancel, { passive: true })
})

onBeforeUnmount(() => {
  media?.removeEventListener('change', onMotionChange)
  window.removeEventListener('pointerup', onWindowUp)
  window.removeEventListener('pointercancel', onWindowCancel)
})

const motionStyle = computed(() => {
  const style: Record<string, string> = { width: props.width }
  if (reduced.value) {
    style['--glare-alpha'] = '0'
    style['--shadow-alpha'] = '0'
    return style as CSSProperties
  }
  const { x, y } = tilt.value
  const energy = Math.min(1, Math.hypot(x, y))
  style['--tilt-rx'] = `${(-y * MAX_TILT_DEG).toFixed(2)}deg`
  style['--tilt-ry'] = `${(x * MAX_TILT_DEG).toFixed(2)}deg`
  style['--glare-x'] = `${(50 + x * 45).toFixed(1)}%`
  style['--glare-y'] = `${(50 + y * 45).toFixed(1)}%`
  style['--glare-alpha'] = engaged.value ? (0.1 + 0.22 * energy).toFixed(3) : '0'
  style['--shadow-alpha'] = engaged.value ? (0.35 + 0.25 * energy).toFixed(3) : '0.3'
  style['--shadow-x'] = `${(-x * 4).toFixed(2)}px`
  style['--shadow-y'] = `${(5 + y * 3).toFixed(2)}px`
  return style as CSSProperties
})
</script>

<template>
  <div
    ref="root"
    class="flip-cover"
    :class="{ 'flip-cover--reduced': reduced }"
    :style="motionStyle"
    :data-flipped="isFlipped() ? '' : undefined"
    :role="flippable() ? 'button' : undefined"
    :tabindex="flippable() ? 0 : undefined"
    :aria-pressed="flippable() ? isFlipped() : undefined"
    :aria-label="flippable() ? label : undefined"
    @click="onClick"
    @keydown="onKeydown"
    @pointerenter="onPointerEnter"
    @pointermove="onPointerMove"
    @pointerleave="onPointerLeave"
    @pointerdown="onPointerDown"
    @dragstart.prevent
  >
    <span class="flip-cover__shadow" aria-hidden="true" />
    <div class="flip-cover__tilt">
      <div class="flip-cover__turner">
        <div class="flip-cover__face flip-cover__face--front">
          <slot />
          <span class="flip-cover__glare" aria-hidden="true" />
        </div>
        <div v-if="$slots.back" class="flip-cover__face flip-cover__face--back" :aria-hidden="!isFlipped()">
          <slot name="back" />
          <span class="flip-cover__glare" aria-hidden="true" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.flip-cover {
  position: relative;
  display: block;
  flex-shrink: 0;
  aspect-ratio: 2 / 3;
  perspective: 900px;
  outline: none;
  touch-action: pan-y pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.flip-cover[role='button'] {
  cursor: pointer;
}

.flip-cover:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
  border-radius: var(--radius-cover-lg);
}

.flip-cover__shadow {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-cover-lg);
  background: color-mix(in srgb, var(--color-ink) 32%, transparent);
  filter: blur(var(--blur-veil));
  opacity: var(--shadow-alpha, 0.3);
  transform: translate(var(--shadow-x, 0px), var(--shadow-y, 5px)) scale(0.94);
  pointer-events: none;
  transition:
    opacity var(--duration-quick) var(--ease-standard),
    transform var(--duration-quick) var(--ease-standard);
  will-change: opacity, transform;
}

.flip-cover__tilt {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transform: rotateX(var(--tilt-rx, 0deg)) rotateY(var(--tilt-ry, 0deg));
  transition: transform var(--duration-quick) var(--ease-standard);
  will-change: transform;
}

.flip-cover__turner {
  position: absolute;
  inset: 0;
  transform-style: preserve-3d;
  transform: rotateY(var(--flip-angle, 0deg));
  transition: transform var(--duration-standard) var(--ease-standard);
  will-change: transform;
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

.flip-cover__glare {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: radial-gradient(circle at var(--glare-x, 50%) var(--glare-y, 50%), var(--color-lamp-glow) 0%, transparent 60%);
  mix-blend-mode: screen;
  opacity: var(--glare-alpha, 0);
  pointer-events: none;
  transition: opacity var(--duration-quick) var(--ease-standard);
}

.flip-cover--reduced .flip-cover__shadow,
.flip-cover--reduced .flip-cover__glare {
  display: none;
}

.flip-cover--reduced .flip-cover__tilt {
  transform: none;
  transition: none;
}

.flip-cover--reduced .flip-cover__turner {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .flip-cover__shadow,
  .flip-cover__glare {
    display: none;
  }

  .flip-cover__tilt {
    transform: none;
    transition: none;
  }

  .flip-cover__turner {
    transition: none;
  }
}
</style>
