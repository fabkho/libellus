<script setup lang="ts">
// How the Ratings fall (issue #78): one row per whole star, 5 down to 1 (a
// 4.75 counts as four), the stars, a bar in the star colour on a hairline, the
// count. A row with books is a button: it opens the books rated so, and the
// "N not yet" over the rows opens the reads not rated yet (#15, #14). While
// the reading record loads (`figures` null) the five rows stand with their
// stars, their empty bars in the loading wave; when the counts come, each bar
// fills to its share (docs/MOTION.md, Loading).
import type { YearFigures } from '~/data/stats'

const props = defineProps<{ figures: YearFigures | null }>()
defineEmits<{ pick: [star: number]; unrated: [] }>()
const { t } = useI18n()
const { count } = useFigures()
const loading = computed(() => !props.figures)
const arriving = useArrival(() => loading.value)
const rows = computed(() => props.figures?.byStar ?? [5, 4, 3, 2, 1].map((star) => ({ star, count: 0 })))
const top = computed(() => Math.max(...rows.value.map((b) => b.count), 1))
</script>

<template>
  <section
    id="ratings"
    class="flex flex-col gap-xs"
    data-testid="profile.ratings"
  >
    <div class="flex items-baseline justify-between gap-md">
      <h2 class="eyebrow">
        {{ t('profile.ratings.title') }}
      </h2>
      <span
        v-if="figures"
        class="figures text-meta text-ink-faint"
        :class="{ arrive: arriving }"
      >
        {{ t('profile.ratings.rated', { count: count(figures.rated) }) }}<template v-if="figures.unrated"> · <button
          type="button"
          class="line -mx-xxs rounded-sm px-xxs"
          :aria-label="t('profile.ratings.notYetOpen', { count: count(figures.unrated) })"
          data-testid="profile.notYet"
          @click="$emit('unrated')"
        >{{ t('profile.ratings.notYet', { count: count(figures.unrated) }) }}</button></template>
      </span>
      <span
        v-else
        class="summary flex items-center"
        aria-hidden="true"
      ><span class="skeleton wave" /></span>
    </div>
    <div class="-mx-sm flex flex-col">
      <button
        v-for="(row, i) in rows"
        :key="row.star"
        type="button"
        class="row flex h-(--size-touch) items-center gap-ms rounded-sm px-sm text-left"
        :disabled="!row.count"
        :aria-hidden="loading || undefined"
        :aria-label="t('profile.ratings.row', { star: row.star, count: count(row.count) }, row.star)"
        :data-testid="`profile.stars.${row.star}`"
        @click="$emit('pick', row.star)"
      >
        <UiStars
          :quarters="row.star * 4"
          :show-value="false"
        />
        <span
          class="relative h-(--stroke-focus) flex-1 rounded-pill bg-hairline-strong"
          :class="{ wave: loading }"
          :style="{ '--wave': i * 0.15 }"
        >
          <span
            class="fill absolute inset-y-0 left-0 rounded-pill bg-star"
            :style="{ '--w': row.count / top }"
          />
        </span>
        <span
          class="figures w-(--size-button-sm) text-right text-meta"
          :class="[row.count ? 'text-ink-muted' : 'text-ink-faint', { arrive: arriving }]"
        >{{ loading ? '' : count(row.count) }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.fill {
  width: 100%;
  transform-origin: left center;
  transform: scaleX(var(--w));
  /* Filling to its share when the counts come (and when another year is picked); transform only, so no layout per frame. */
  transition: transform var(--duration-standard) var(--ease-standard);
}
.summary {
  height: var(--text-meta--line-height);
}
.summary > * {
  width: calc(var(--spacing-xxxl) + var(--spacing-xl));
  height: 62%;
}
.row:not(:disabled):active,
.line:active {
  background: var(--color-fill);
}
@media (hover: hover) {
  .row:not(:disabled):hover,
  .line:hover {
    background: var(--color-fill);
  }
}
</style>
