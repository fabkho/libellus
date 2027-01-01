<script setup lang="ts">
// A Collection's face wherever lists show one: her custom image when loaded, else the 4-book
// mosaic (or at row size the first Book's cover / an empty outline). Decorative: the name beside it names it.
import type { Book } from '~/data/books'

const props = withDefaults(defineProps<{
  /** The Collection's first Books, in its order (at most MOSAIC_SIZE). */
  covers: readonly Book[]
  /** The object URL of her custom cover while loaded; null/absent falls back to the mosaic. */
  url?: string | null
  /** `mosaic` the 92 × 132 Collection face; `xs` a single 30 × 45 cover. */
  size?: 'mosaic' | 'xs'
  /** At `xs`, draw the hairline empty outline when there is neither a custom cover nor a Book. */
  empty?: boolean
  eager?: boolean
  /** `data-testid` on the face (which face is showing is readable from `data-cover`). */
  testid?: string
}>(), { url: null, size: 'mosaic', empty: true, eager: false, testid: undefined })

const coverHosts = { ...useCoverHosts(), proxy: false }
const broken = ref<string | null>(null)
const showCustom = computed(() => Boolean(props.url) && props.url !== broken.value)
const kind = computed(() => (showCustom.value ? 'custom' : props.size === 'xs' ? (props.covers[0] ? 'book' : 'empty') : 'mosaic'))
</script>

<template>
  <span
    class="collection-face relative block shrink-0 overflow-hidden"
    :class="size === 'xs' ? 'xs' : 'mosaic-face'"
    :data-cover="kind"
    :data-testid="testid"
    aria-hidden="true"
  >
    <img
      v-if="showCustom"
      :src="url!"
      alt=""
      draggable="false"
      class="size-full object-cover"
      data-cover-image
      @error="broken = url ?? null"
    >
    <template v-else-if="size === 'xs'">
      <UiBookCover
        v-if="covers[0]"
        decorative
        :title="covers[0].title"
        :authors="covers[0].authors"
        v-bind="coverImage(covers[0], 'xs', coverHosts)"
        :thumbhash="covers[0].coverThumbhash"
        :colors="covers[0].coverColors"
        size="xs"
        :eager="eager"
      />
      <span
        v-else-if="empty"
        class="empty block size-full"
      />
    </template>
    <CollectionsMosaic
      v-else
      :covers="covers"
      :eager="eager"
    />
  </span>
</template>

<style scoped>
/* The mosaic's own footprint: two 40 px covers a row, the 4 px gap and the 4 px card padding. */
.mosaic-face {
  width: calc(2 * var(--size-cover-sm) + 3 * var(--spacing-xs));
  height: calc(3 * var(--size-cover-sm) + 3 * var(--spacing-xs));
  border-radius: var(--radius-md);
  background: var(--color-surface-raised);
}

.xs {
  width: var(--size-cover-xs);
  height: calc(var(--size-cover-xs) * 1.5);
  border-radius: var(--radius-cover-sm);
}

.xs[data-cover='custom'] {
  box-shadow: var(--shadow-cover);
}

.collection-face[data-cover='custom']::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  content: '';
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline-strong);
  pointer-events: none;
}

.empty {
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline-strong);
}
</style>
