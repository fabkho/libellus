import { computed, reactive, shallowRef } from 'vue'
import { pinch, type Point } from '#layers/ui/app/utils/imageCrop'
import {
  clampCoverPan,
  coverCropRect,
  coverFrame,
  coverScale,
  initialCoverCrop,
  panCoverCrop,
  zoomCoverCrop,
  type CoverCropState,
  type CoverImageSize,
  type CoverRect,
} from '~/data/collectionCover'

/**
 * The Collection cover crop's pointer and zoom state on top of the pure 2:3
 * geometry (`data/collectionCover.ts`): pan with one finger or the mouse,
 * pinch with two, wheel and slider for the zoom, keys for both. `width()` is
 * read on every gesture (a rotated phone keeps working); the frame is the even
 * 2:3 portrait box `coverFrame(width)`.
 */
export function useCollectionCoverCrop(width: () => number) {
  const state = reactive<CoverCropState>({ zoom: 1, x: 0, y: 0 })
  const image = shallowRef<CoverImageSize | null>(null)
  const pointers = new Map<number, Point>()
  let lastPinch: { distance: number; middle: Point } | null = null
  const frame = computed(() => coverFrame(width()))

  function set(next: CoverCropState) {
    state.zoom = next.zoom
    state.x = next.x
    state.y = next.y
  }

  function open(size: CoverImageSize) {
    image.value = size
    pointers.clear()
    lastPinch = null
    set(initialCoverCrop(size, frame.value))
  }

  function local(event: PointerEvent | WheelEvent): Point {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }

  function onPointerDown(event: PointerEvent) {
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
    pointers.set(event.pointerId, local(event))
    lastPinch = null
  }

  function onPointerMove(event: PointerEvent) {
    const picture = image.value
    const previous = pointers.get(event.pointerId)
    if (!picture || previous === undefined) return
    const point = local(event)
    pointers.set(event.pointerId, point)
    const size = frame.value

    if (pointers.size === 1) {
      set(panCoverCrop(state, point.x - previous.x, point.y - previous.y, picture, size))
      return
    }
    const [a, b] = [...pointers.values()]
    if (!a || !b) return
    const now = pinch(a, b)
    if (lastPinch && lastPinch.distance > 0) {
      const factor = now.distance / lastPinch.distance
      const zoomed = zoomCoverCrop(state, state.zoom * factor, now.middle, picture, size)
      const dx = now.middle.x - lastPinch.middle.x
      const dy = now.middle.y - lastPinch.middle.y
      set(panCoverCrop(zoomed, dx, dy, picture, size))
    }
    lastPinch = now
  }

  function onPointerUp(event: PointerEvent) {
    pointers.delete(event.pointerId)
    lastPinch = null
  }

  function onWheel(event: WheelEvent) {
    const picture = image.value
    if (!picture) return
    event.preventDefault()
    const factor = Math.exp(-event.deltaY / 400)
    set(zoomCoverCrop(state, state.zoom * factor, local(event), picture, frame.value))
  }

  /** The frame changed size (rotation, a resized window): the same crop, scaled along. */
  function resize(from: number, to: number) {
    const picture = image.value
    if (!picture || from <= 0 || to <= 0 || from === to) return
    const ratio = to / from
    set(clampCoverPan({ zoom: state.zoom, x: state.x * ratio, y: state.y * ratio }, picture, coverFrame(to)))
  }

  /** The slider: zooms around the frame's centre. */
  function setZoom(zoom: number) {
    const picture = image.value
    if (!picture) return
    const size = frame.value
    set(zoomCoverCrop(state, zoom, { x: size.width / 2, y: size.height / 2 }, picture, size))
  }

  /** Keyboard pan: moves the picture by `dx`/`dy` CSS pixels, never past the frame's edges. */
  function nudge(dx: number, dy: number) {
    const picture = image.value
    if (!picture) return
    set(panCoverCrop(state, dx, dy, picture, frame.value))
  }

  function rect(): CoverRect | null {
    return image.value ? coverCropRect(state, image.value, frame.value) : null
  }

  /** Where and how large to draw the picture in the frame, in CSS pixels. */
  function placement() {
    const picture = image.value
    if (!picture) return null
    const scale = coverScale(picture, frame.value) * state.zoom
    return { x: state.x, y: state.y, width: picture.width * scale, height: picture.height * scale }
  }

  return { state, frame, open, onPointerDown, onPointerMove, onPointerUp, onWheel, resize, setZoom, nudge, rect, placement }
}
