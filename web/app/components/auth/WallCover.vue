<script setup lang="ts">
// One cover of the sign-in wall (components/auth/Frame.vue), drawn on a canvas: an <img> made the cover
// the page's LCP (form 2.1 s to 5.6 s, docs/perf/final-round.md, finding 1). Same URL, low priority, manual
// object-fit: cover; aria-hidden, not focusable; fades in (docs/MOTION.md), Reduce Motion immediate; failure draws nothing.
const props = defineProps<{ src: string }>()
const emit = defineEmits<{ failed: [] }>()

// The size of the `lg` cover (240 × 360, utils/cover.ts): the bitmap the canvas is drawn at.
const WIDTH = 240
const HEIGHT = 360

const canvas = ref<HTMLCanvasElement>()
const drawn = ref(false)

onMounted(() => {
  const image = new Image()
  // Read with CORS, deliberately: the worker keeps every cover asked for without it (nuxt.config.ts,
  // request.mode === 'no-cors'), putting catalogue covers in a signed-out member's cache after sign-out emptied it
  // (e2e/device-data.spec.ts). Apple sends access-control-allow-origin: *; else nothing is drawn and the board shows.
  image.crossOrigin = 'anonymous'
  image.decoding = 'async'
  image.fetchPriority = 'low'
  image.onload = () => {
    const context = canvas.value?.getContext('2d')
    if (!context || !image.naturalWidth) return emit('failed')
    // object-fit: cover: the largest 2 : 3 window of the picture, centred.
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight)
    const [sw, sh] = [WIDTH / scale, HEIGHT / scale]
    context.drawImage(image, (image.naturalWidth - sw) / 2, (image.naturalHeight - sh) / 2, sw, sh, 0, 0, WIDTH, HEIGHT)
    drawn.value = true
  }
  image.onerror = () => emit('failed')
  image.src = props.src
})
</script>

<template>
  <canvas
    ref="canvas"
    class="cover"
    :class="{ 'cover-in': drawn }"
    :width="WIDTH"
    :height="HEIGHT"
  />
</template>

<style scoped>
/* The real cover over its board; the board shows until it is drawn, or when it fails. */
.cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  opacity: 0;
  transition: opacity var(--duration-standard) var(--ease-standard);
}

.cover-in {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .cover {
    transition: none;
  }
}
</style>
