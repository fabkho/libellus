<script setup lang="ts">
// A short burst of lamp sparks at a point, drawn on a viewport canvas above the
// page and removed once it has faded. The caller decides when a celebration has
// been earned (`spark(x, y)`; the viewport's middle when no point is given);
// nothing here listens for taps, takes a pointer target, or is announced.
// The colour is resolved from the CSS tokens at draw time, the burst's clock
// starts on its first painted frame, and Reduce Motion draws nothing.
import { nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue'
import { prefersReducedMotion } from '#layers/ui/app/utils/motion'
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
    /** The whole burst in milliseconds. */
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
    duration: 500,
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

function resolveColor(element: HTMLCanvasElement): string {
  const source = props.color.trim()
  const token = /^var\(\s*(--[\w-]+)\s*\)$/.exec(source)?.[1]
  const style = getComputedStyle(element)
  if (token) {
    const fromToken = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
    const fromElement = style.getPropertyValue(token).trim()
    return fromToken || fromElement || style.color || 'currentColor'
  }
  return source || style.color || 'currentColor'
}

function fit(element: HTMLCanvasElement): { width: number; height: number; ratio: number } {
  const width = window.innerWidth
  const height = window.innerHeight
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  element.width = Math.max(1, Math.round(width * ratio))
  element.height = Math.max(1, Math.round(height * ratio))
  return { width, height, ratio }
}

function paint(element: HTMLCanvasElement, width: number, height: number, ratio: number, ink: string, progress: number) {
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
  for (const ray of sparkRays(props.count, progress, props.radius, props.length)) {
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
    const { width, height, ratio } = fit(element)
    const ink = resolveColor(element)

    const step = (timestamp: number) => {
      if (mine !== generation) return
      if (startedAt === null) startedAt = timestamp
      const progress = sparkProgress(timestamp - startedAt, props.duration)
      if (progress >= 1) {
        frame = 0
        showing.value = false
        return
      }
      paint(element, width, height, ratio, ink, progress)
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
    <canvas v-if="showing" ref="canvas" class="spark-burst" aria-hidden="true" />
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
