<script setup lang="ts">
// Shared Book cover frame (docs/covers.md, Tall covers): keeps UiCover's token
// slot size for layouts and rows, narrowing tall artwork inside it at the full
// slot height; standard 2:3 fills the slot exactly, wider art still crops.
import { ref, useId } from 'vue'
import type { CoverColors } from '~/data/books'
import { useCoverFit } from '~/components/book/bookSheetCoverFit'

const props = withDefaults(defineProps<{
  title: string
  authors?: readonly string[]
  src?: string | null
  fallbacks?: readonly string[]
  srcset?: string | null
  sizes?: string
  identity?: string
  artworkOf?: (url: string) => string
  thumbhash?: string | null
  colors?: CoverColors | null
  size?: 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  glow?: boolean
  eager?: boolean
  priority?: boolean
  decorative?: boolean
  whole?: boolean
  kind?: 'book' | 'screen'
  tilt?: boolean
  /** The Book page key this cover opens (data-book-cover-key, for the Book sheet close target). */
  bookKey?: string
}>(), {
  authors: () => [],
  src: null,
  fallbacks: () => [],
  srcset: null,
  sizes: undefined,
  identity: undefined,
  artworkOf: undefined,
  thumbhash: null,
  colors: null,
  size: 'sm',
  glow: false,
  eager: false,
  priority: false,
  decorative: false,
  whole: false,
  kind: 'book',
  tilt: false,
  bookKey: undefined,
})

const emit = defineEmits<{ fallback: [value: boolean] }>()
const flightId = useId()

const frameEl = useTemplateRef<HTMLElement>('frameEl')
const fallback = ref(false)
const source = () => (!fallback.value && props.src ? `${props.identity ?? `${props.title}\n${(props.authors ?? []).join('\n')}`}\0${props.src}` : null)
const { coverFitStyle, onCoverLoad } = useCoverFit(source, frameEl, '--book-cover-ratio')
function onFallback(value: boolean) {
  fallback.value = value
  emit('fallback', value)
}
const sizeVar = computed(() => `--size-cover-${props.size}`)
const frameStyle = computed(() => [
  { '--book-cover-w': `var(${sizeVar.value})`, '--book-cover-h': `calc(var(${sizeVar.value}) * 1.5)` },
  coverFitStyle.value,
])
const artStyle = computed(() => (props.whole ? { width: '100%' } : undefined))
</script>

<template>
  <div
    ref="frameEl"
    class="book-cover-frame"
    :data-book-cover-key="bookKey"
    :data-book-flight-id="flightId"
    :style="frameStyle"
    @load.capture="onCoverLoad"
  >
    <UiCover
      class="book-cover-art"
      :title="title"
      :authors="authors"
      :src="src"
      :fallbacks="fallbacks"
      :srcset="srcset"
      :sizes="sizes"
      :identity="identity"
      :artwork-of="artworkOf"
      :thumbhash="thumbhash"
      :colors="colors"
      :size="size"
      :glow="glow"
      :eager="eager"
      :priority="priority"
      :decorative="decorative"
      :whole="whole"
      :kind="kind"
      :tilt="tilt"
      :style="artStyle"
      @fallback="onFallback"
    />
  </div>
</template>

<style scoped>
.book-cover-frame {
  position: relative;
  display: block;
  flex-shrink: 0;
  width: var(--book-cover-w);
  height: var(--book-cover-h);
}

.book-cover-frame :deep(.book-cover-art) {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: min(100%, calc(var(--book-cover-h) * var(--book-cover-ratio, 0.6666667)));
  height: 100%;
  aspect-ratio: auto;
  transform: translateX(-50%);
}
</style>
