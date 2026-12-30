<script setup lang="ts">
// One mounted comic page. The parent coordinator owns the lease; this component only presents
// its surface: a canvas lease mounts directly in the page host (no duplicate DOM canvas), a
// bitmap/blob surface gets an object URL or a one-off painted canvas. Never inverts or recolours
// the artwork; alt text comes from the page label/words.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { PageRenderLease } from '@libellus/reader-engine/types'

const props = defineProps<{
  ordinal: number
  lease: PageRenderLease | null
  alt: string
}>()

const emit = defineEmits<{ ready: [] }>()

const imageUrl = ref<string | null>(null)
const canvasHost = ref<HTMLElement | null>(null)
const canvasSurface = computed(() => {
  const kind = props.lease?.surface.kind
  return kind === 'canvas' || kind === 'bitmap'
})

let mountedCanvas: HTMLCanvasElement | null = null
let ownedCanvas: HTMLCanvasElement | null = null

function revoke() {
  if (imageUrl.value && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(imageUrl.value)
  imageUrl.value = null
}

function detach() {
  if (mountedCanvas) {
    const canvas = mountedCanvas
    mountedCanvas = null
    try {
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas)
    } catch {
      // already detached
    }
  }
  if (ownedCanvas) {
    const canvas = ownedCanvas
    ownedCanvas = null
    try {
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas)
      canvas.width = 0
      canvas.height = 0
    } catch {
      // already detached
    }
  }
}

function mountLeaseCanvas(canvas: HTMLCanvasElement, host: HTMLElement) {
  try {
    canvas.classList.add('comic-surface')
    canvas.setAttribute('data-testid', 'comic.pageCanvas')
    canvas.setAttribute('draggable', 'false')
    // The page host sets the layout box; the backing store keeps the lease's pixel size.
    canvas.style.width = '100%'
    canvas.style.height = '100%'
  } catch {
    // A synthetic surface without DOM helpers still mounts below.
  }
  host.appendChild(canvas)
  mountedCanvas = canvas
}

function paintBitmap(lease: PageRenderLease, host: HTMLElement) {
  const surface = lease.surface
  const source = surface.bitmap
  if (!source) return
  const width = Number.isFinite(lease.pixelWidth) && lease.pixelWidth > 0 ? lease.pixelWidth : surface.width
  const height = Number.isFinite(lease.pixelHeight) && lease.pixelHeight > 0 ? lease.pixelHeight : surface.height
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  canvas.className = 'comic-surface'
  canvas.setAttribute('data-testid', 'comic.pageCanvas')
  const context = canvas.getContext('2d')
  if (!context) return
  try {
    context.drawImage(source as CanvasImageSource, 0, 0, canvas.width, canvas.height)
  } catch {
    // A surface that cannot be painted stays blank; the coordinator still owns its release.
    return
  }
  host.appendChild(canvas)
  ownedCanvas = canvas
}

function markReady() {
  emit('ready')
}

watch(
  () => props.lease,
  async (lease) => {
    detach()
    revoke()
    if (!lease) return
    if (lease.surface.kind === 'blob' && lease.surface.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      imageUrl.value = URL.createObjectURL(lease.surface.blob)
      return
    }
    await nextTick()
    if (props.lease !== lease) return
    const host = canvasHost.value
    if (!host) return
    const surface = lease.surface
    if (surface.kind === 'canvas' && surface.canvas) {
      mountLeaseCanvas(surface.canvas as HTMLCanvasElement, host)
      markReady()
    } else if (surface.kind === 'bitmap' && surface.bitmap) {
      paintBitmap(lease, host)
      markReady()
    }
  },
  { immediate: true, flush: 'pre' },
)

onBeforeUnmount(() => {
  detach()
  revoke()
})
</script>

<template>
  <div
    class="comic-page"
    role="img"
    :aria-label="alt"
    :data-page="ordinal"
    :data-has-lease="lease ? 'true' : undefined"
  >
    <img
      v-if="imageUrl"
      class="comic-surface"
      :src="imageUrl"
      :alt="alt"
      draggable="false"
      data-testid="comic.pageImage"
      @load="markReady"
      @error="markReady"
    >
    <div
      v-else-if="canvasSurface"
      ref="canvasHost"
      class="comic-surface-host"
    />
  </div>
</template>

<style scoped>
.comic-page {
  position: absolute;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
}
.comic-surface-host {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.comic-surface {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
  user-select: none;
  -webkit-user-drag: none;
  /* Never invert or recolour the artwork. */
  filter: none;
  background: transparent;
}</style>
