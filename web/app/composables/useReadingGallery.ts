import { addMover, durationToken, easingToken, prefersReducedMotion, progressAt } from '#layers/ui/app/utils/motion'
import type { LibraryEntry } from '~/data/library'
import type { ReadingGalleryLayout } from '~/stores/readingLayout'
import { galleryOffset, releaseStep, unfold } from '~/utils/readingGallery'

type Drag = {
  id: number
  x: number
  y: number
  last: number
  time: number
  velocity: number
  stride: number
  from: number
  origin: number
  initial: number[]
}

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))

/** One motion clock for taps, interrupted taps and direct manipulation of the live cards. */
export function useReadingGallery(props: { entries: readonly LibraryEntry[]; layout: ReadingGalleryLayout }) {
  const count = computed(() => props.entries.length)
  const accordion = computed(() => props.layout === 'accordion')
  const loop = computed(() => !accordion.value && count.value > 2)
  const bound = (x: number) => loop.value ? x : clamp(x, 0, count.value - 1)
  const offset = (i: number, center: number) => galleryOffset(i, center, count.value, loop.value)
  const active = ref(0)
  const position = ref(0)
  const widths = shallowRef<number[]>([])
  const moving = ref(false)
  let frame = 0
  let drag: Drag | null = null
  let suppressClick = false
  let wheelTimer: ReturnType<typeof setTimeout> | undefined

  function settle() {
    cancelAnimationFrame(frame)
    moving.value = false
    position.value = active.value
    widths.value = props.entries.map((_, i) => Number(i === active.value))
  }

  // Keep the book, not the index, on a start, a reorder or a layout switch. A finish reveals its neighbour.
  const ids = computed(() => props.entries.map(entry => entry.id))
  watch([ids, () => props.layout] as const, ([next, layout], [previous, oldLayout]) => {
    if (previous && layout === oldLayout && next.length === previous.length && next.every((id, i) => id === previous[i])) return
    const selected = previous?.[active.value]
    const index = selected ? next.indexOf(selected) : -1
    active.value = index < 0 ? Math.min(active.value, next.length - 1) : index
    drag = null
    settle()
  }, { immediate: true })

  function go(index: number, velocity = 0, tap = true) {
    if (drag?.stride) return
    cancelAnimationFrame(frame)
    const from = position.value
    const to = Math.round(from + offset(bound(index), from))
    const initial = widths.value
    const width = initial[to]
    const remaining = accordion.value && width !== undefined ? 1 - width : Math.abs(from - to)
    active.value = (to % count.value + count.value) % count.value
    if (prefersReducedMotion() || (remaining < 0.001 && Math.abs(from - to) < 0.001)) return settle()

    moving.value = true
    const start = performance.now()
    const duration = tap ? durationToken('unfold') : durationToken('quick') + durationToken('sheet') * Math.min(1, remaining)
    if (!duration) return settle()
    const curve = easingToken('unfold')
    const slope = clamp(velocity * Math.sign(to - from) * duration / 1000 / Math.max(remaining, 0.01), 0, 2.5)
    const tick = (now: number) => {
      const t = clamp((now - start) / duration, 0, 1)
      if (t >= 1) return settle()
      if (accordion.value) {
        // Cubic Hermite on release: match the finger's speed, arrive at rest.
        const ease = tap ? progressAt(curve, t) : t * t * (3 - 2 * t) + slope * t * (1 - t) ** 2
        position.value = from + (to - from) * ease
        widths.value = unfold(initial, to, ease)
      } else {
        // Critically damped spring, sampled by elapsed time rather than frame count.
        const delta = from - to
        position.value = to + (delta + (velocity * duration / 1000 + 8 * delta) * t) * Math.exp(-8 * t)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  function down(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || drag?.stride) return
    // UiPressLink normally navigates on mouse-down. Here it must wait for
    // click, just like touch, because the press could still become a drag.
    if (event.pointerType === 'mouse' && event.target instanceof Element && event.target.closest('a')) event.stopPropagation()
    suppressClick = false
    drag = {
      id: event.pointerId, x: event.clientX, y: event.clientY, last: event.clientX, time: event.timeStamp,
      velocity: 0, stride: 0, from: 0, origin: 0, initial: [],
    }
  }

  function move(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return
    // A mouse can leave the stage and be released before we have captured it.
    if (!event.buttons && event.pointerType === 'mouse') {
      up(event)
      return
    }
    const dx = drag.x - event.clientX
    if (!drag.stride) {
      const dy = Math.abs(drag.y - event.clientY)
      if (Math.max(Math.abs(dx), dy) < 6) return
      suppressClick = true
      if (dy > Math.abs(dx)) {
        drag = null
        return
      }
      const stage = event.currentTarget as HTMLElement
      stage.setPointerCapture(event.pointerId)
      cancelAnimationFrame(frame)
      moving.value = true
      drag.origin = position.value
      drag.initial = widths.value
      drag.from = accordion.value ? widths.value.indexOf(Math.max(...widths.value)) : Math.round(position.value)
      drag.stride = stage.clientWidth * (accordion.value ? 0.65 : 0.76)
    }
    const dt = event.timeStamp - drag.time
    if (dt > 0) {
      const velocity = (drag.last - event.clientX) / dt
      drag.velocity = dt > 85 ? 0 : 0.35 * drag.velocity + 0.65 * velocity
      drag.last = event.clientX
      drag.time = event.timeStamp
    }
    if (prefersReducedMotion()) return
    const raw = (accordion.value ? drag.from : drag.origin) + clamp(dx / drag.stride, -1, 1)
    const pull = 0.32 * Math.tanh((raw - bound(raw)) * 3)
    if (accordion.value) {
      const next = bound(drag.from + Math.sign(dx))
      const t = Math.min(1, Math.abs(dx / drag.stride))
      position.value = drag.origin + (next - drag.origin) * t + pull
      widths.value = unfold(drag.initial, next, t)
    } else position.value = bound(raw) + pull
  }

  function up(event: PointerEvent) {
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return
    if (!drag || drag.id !== event.pointerId) return
    const gesture = drag
    drag = null
    if (!gesture.stride) return
    if (event.type !== 'pointerup') return go(active.value, 0, false)
    const velocity = event.timeStamp - gesture.time > 80 ? 0 : clamp(1000 * gesture.velocity / gesture.stride, -5, 5)
    go(gesture.from + releaseStep(gesture.x - event.clientX, gesture.stride, velocity), velocity, false)
  }

  function click(event: MouseEvent) {
    if (suppressClick && event.detail) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  function wheel(event: WheelEvent) {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
    event.preventDefault()
    if (!wheelTimer && Math.abs(event.deltaX) > 3) go(active.value + Math.sign(event.deltaX))
    else if (!wheelTimer) return
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => { wheelTimer = undefined }, durationToken('quick'))
  }

  const unregister = addMover(() => moving.value)
  function stop() {
    drag = null
    clearTimeout(wheelTimer)
    wheelTimer = undefined
    settle()
  }
  onDeactivated(stop)
  onBeforeUnmount(() => {
    unregister()
    stop()
  })

  return { active, position, widths, moving, bound, offset, go, down, move, up, click, wheel }
}
