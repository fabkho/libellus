<script setup lang="ts">
// One mounted comic page. The parent coordinator owns the lease; this component only presents
// its surface (blob -> object URL, bitmap/canvas -> a painted canvas) and revokes its own URL.
// Never inverts or recolours the artwork; alt text comes from the page label/words.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { PageRenderLease } from '@libellus/reader-engine/types'

const props = defineProps<{
  ordinal: number
  lease: PageRenderLease | null
  alt: string
  loadingLabel: string
}>()

const imageUrl = ref<string | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)

function revoke() {
  if (imageUrl.value && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(imageUrl.value)
  imageUrl.value = null
}

async function paint() {
  const lease = props.lease
  const element = canvas.value
  if (!lease || !element) return
  const surface = lease.surface
  const source = surface.kind === 'bitmap' ? surface.bitmap : surface.kind === 'canvas' ? surface.canvas : null
  if (!source) return
  const width = Number.isFinite(lease.pixelWidth) && lease.pixelWidth > 0 ? lease.pixelWidth : surface.width
  const height = Number.isFinite(lease.pixelHeight) && lease.pixelHeight > 0 ? lease.pixelHeight : surface.height
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
  element.width = Math.max(1, Math.round(width))
  element.height = Math.max(1, Math.round(height))
  const context = element.getContext('2d')
  if (!context) return
  try {
    context.drawImage(source as CanvasImageSource, 0, 0, element.width, element.height)
  } catch {
    // A surface that cannot be painted stays blank; the coordinator still owns its release.
  }
}

watch(
  () => props.lease,
  async (lease) => {
    revoke()
    if (lease?.surface.kind === 'blob' && lease.surface.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      imageUrl.value = URL.createObjectURL(lease.surface.blob)
      return
    }
    await nextTick()
    await paint()
  },
  { immediate: true },
)

onBeforeUnmount(revoke)
</script>

<template>
  <div class="comic-page" role="img" :aria-label="alt" :data-page="ordinal" :data-has-lease="lease ? 'true' : undefined">
    <img v-if="imageUrl" class="comic-surface" :src="imageUrl" :alt="alt" draggable="false" data-testid="comic.pageImage" />
    <canvas v-else-if="lease && lease.surface.kind !== 'blob'" ref="canvas" class="comic-surface" data-testid="comic.pageCanvas" />
    <span v-else class="comic-loading" aria-hidden="true">{{ loadingLabel }}</span>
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
}
.comic-loading {
  color: #d5d5d8;
  font-size: 0.8125rem;
  background: rgb(255 255 255 / 0.06);
  border-radius: 4px;
  padding: 4px 8px;
}
</style>
