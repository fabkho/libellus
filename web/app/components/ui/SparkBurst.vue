<script setup lang="ts">
// A short burst of lamp sparks at a point, drawn on a viewport canvas above the
// page and removed once it has faded. The caller decides when a celebration has
// been earned (`spark(x, y)`; the viewport's middle when no point is given);
// nothing here listens for taps, takes a pointer target, or is announced.
// The colour is resolved from the CSS tokens at draw time, the burst's clock
// starts on its first painted frame, and Reduce Motion draws nothing.
import { nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue'
import { durationToken, easingToken, prefersReducedMotion, progressAt } from '#layers/ui/app/utils/motion'
import { sparkOpacity, sparkProgress, sparkRays } from '~/utils/sparkBurst'

const props = withDefaults(
  defineProps<{
    /** How many strokes radiate from the point. */
    count?: number
    /** How far from the point the strokes travel. */
    radius?: number
    /** Length of each stroke. */
    length?: number
    /** Stroke width in CSS pixels. */
    stroke?: number
    /** Soft glow strength behind each stroke (0 turns it off). */
    glow?: number
    /** The whole burst in milliseconds; defaults to twice `standard` at draw time. */
    duration?: number
    /** Any CSS colour, or `var(--token)` resolved against the document at draw time. */
    color?: string
  }>(),
  {
    count: 12,
    radius: 26,
    length: 12,
    stroke: 2,
    glow: 0.35,
    color: 'var(--color-accent)',
  },
)

interface Point {
  x: number
  y: number
}

const showing = ref(false)
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')

let origin: Point = { x: 0, y: 0 }
let frame = 0
let startedAt: number | null = null
let generation = 0
let resizeObserver: ResizeObserver | null = null
let resizeListener: (() => void) | null = null

function resolveColor(element: HTMLCanvasElement): string {
  const source = props.color.trim()
  const token = /^var\(\s*(--[\w-]+)\s*\)$/.exec(source)?.[1]
  const style = getComputedStyle(element)
  const root = getComputedStyle(document.documentElement)
  if (token) {
    const fromElement = style.getPropertyValue(token).trim()
    const fromRoot = root.getPropertyValue(token).trim()
    return fromElement || fromRoot || style.color || 'currentColor'
  }
  return source || style.color || 'currentColor'
}

function fit(element: HTMLCanvasElement): { width: number; height: number; ratio: number } {
  const width = element.clientWidth || window.innerWidth || 1
  const height = element.clientHeight || window.innerHeight || 1
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  element.width = Math.max(1, Math.round(width * ratio))
  element.height = Math.max(1, Math.round(height * ratio))
  return { width, height, ratio }
}

function paint(
  element: HTMLCanvasElement,
  width: number,
  height: number,
  ratio: number,
  ink: string,
  progress: number,
  easing: string,
) {
  const context = element.getContext('2d')
  if (!context) return
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, width, height)
  const fade = sparkOpacity(progress)
  if (fade <= 0) return

  context.save()
  context.globalAlpha = fade
  context.strokeStyle = ink
  context.lineWidth = Math.max(0.5, props.stroke)
  context.lineCap = 'round'
  context.shadowColor = ink
  context.shadowBlur = Math.max(0, props.glow) * 28
  const eased = progressAt(easing, progress)
  for (const ray of sparkRays(props.count, eased, props.radius, props.length)) {
    context.beginPath()
    context.moveTo(origin.x + ray.cos * ray.from, origin.y + ray.sin * ray.from)
    context.lineTo(origin.x + ray.cos * ray.to, origin.y + ray.sin * ray.to)
    context.stroke()
  }
  context.restore()
}

function stop() {
  generation += 1
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  startedAt = null
  resizeObserver?.disconnect()
  resizeObserver = null
  if (resizeListener) {
    window.removeEventListener('resize', resizeListener)
    resizeListener = null
  }
}

function spark(x?: number, y?: number) {
  if (prefersReducedMotion()) return
  stop()
  const mine = generation
  origin = {
    x: typeof x === 'number' && Number.isFinite(x) ? x : window.innerWidth / 2,
    y: typeof y === 'number' && Number.isFinite(y) ? y : window.innerHeight / 2,
  }
  showing.value = true
  void nextTick(() => {
    if (mine !== generation) return
    const element = canvas.value
    if (!element) {
      showing.value = false
      return
    }
    let { width, height, ratio } = fit(element)
    const ink = resolveColor(element)
    const easing = easingToken('standard')
    const duration = props.duration ?? durationToken('standard') * 2
    let current = 0

    const refit = () => {
      if (mine !== generation) return
      const next = fit(element)
      width = next.width
      height = next.height
      ratio = next.ratio
      if (startedAt !== null) paint(element, width, height, ratio, ink, current, easing)
    }

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(refit)
      resizeObserver.observe(element)
    } else {
      resizeListener = refit
      window.addEventListener('resize', refit)
    }

    const step = (timestamp: number) => {
      if (mine !== generation) return
      if (startedAt === null) startedAt = timestamp
      const progress = sparkProgress(timestamp - startedAt, duration)
      if (progress >= 1) {
        frame = 0
        showing.value = false
        stop()
        return
      }
      current = progress
      paint(element, width, height, ratio, ink, progress, easing)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  })
}

onBeforeUnmount(() => {
  stop()
})

defineExpose({ spark })
</script>

<template>
  <Teleport to="body">
    <canvas
      v-if="showing"
      ref="canvas"
      class="spark-burst"
      aria-hidden="true"
    />
  </Teleport>
</template>

<style scoped>
.spark-burst {
  position: fixed;
  inset: 0;
  z-index: 60;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
