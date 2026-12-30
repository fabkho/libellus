<script setup lang="ts">
// A small column chart (issue #78): books per month of a year, or per year.
// One column per value, its count over it, its label under it; the `lit`
// column (this month, this year) in the lamp colour, the others ink, quiet.
// A column with books is a button (a month opens its books, a year its
// review); an empty one is a dot on the line. The chart is always the same
// height, whatever the counts: switching years only moves the bars, never
// what is under the chart.
//
// While the reading record loads (`columns` null) the chart stands at its
// height with `placeholders` quiet bars in the loading wave, each rising and
// falling a little after the one before it, and the labels' line kept empty
// (only the bars stand in); when the counts come, every bar grows from where
// the wave left it to its own height (docs/MOTION.md, Loading), and the
// counts and labels arrive over them.
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'

const props = withDefaults(
  defineProps<{
    columns: readonly { key: number; count: number; label: string; name: string }[] | null
    lit?: number | null
    testid: string
    /** How many bars the loading wave has: the guess at how many columns will come. */
    placeholders?: number
    /** Only the chart, nothing to open (a reading page, #171): each column a labelled figure, not a button. */
    still?: boolean
  }>(),
  { lit: null, placeholders: 12, still: false },
)
defineEmits<{ pick: [key: number] }>()
const { t } = useI18n()
const { count } = useFigures()
const top = computed(() => Math.max(...(props.columns ?? []).map((c) => c.count), 1))
const loading = computed(() => props.columns === null)
const arriving = useArrival(() => loading.value)

const root = useTemplateRef<HTMLElement>('root')
const bars = () => [...(root.value?.querySelectorAll<HTMLElement>('.bar') ?? [])]
// The bar's full layout height is `--columns-h` (spacing-xxxl + spacing-md = 80 px); the shortest
// bar is still the 2 px dot (`--stroke-focus`). Scaling the full-height bar and moving the count by
// the same amount keeps the label on top of the bar without laying out a frame.
const COLUMNS_H = 80
const MIN_SCALE = 2 / COLUMNS_H
const barScale = (count: number) => Math.max(count / top.value, MIN_SCALE)
// The wave's bars as they stand the moment the counts come (before they are replaced)…
let waveHeights: number[] = []
watch(
  loading,
  (now, before) => {
    if (before && !now) waveHeights = bars().map((bar) => bar.getBoundingClientRect().height)
  },
  { flush: 'pre' },
)
// …and the real bars growing from there, one for one (a bar the wave did not have grows from the line).
watch(
  loading,
  (now, before) => {
    if (!before || now || prefersReducedMotion()) return
    const timing = { duration: durationToken('standard'), easing: easingToken('standard') }
    bars().forEach((bar, i) => {
      if (bar.classList.contains('none')) return
      const height = bar.getBoundingClientRect().height
      const layout = bar.offsetHeight
      bar.animate(
        [{ transform: `scaleY(${(waveHeights[i] ?? 0) / layout})` }, { transform: `scaleY(${height / layout})` }],
        timing,
      )
    })
  },
  { flush: 'post' },
)
</script>

<template>
  <div
    ref="root"
    class="flex items-stretch gap-xs"
    :data-testid="testid"
  >
    <template v-if="!columns">
      <span
        v-for="i in placeholders"
        :key="i"
        class="flex min-w-0 flex-1 flex-col items-center gap-xs py-xxs"
        aria-hidden="true"
      >
        <span class="track w-full">
          <span
            class="bar waving"
            :style="{ '--wave': ((i - 1) / placeholders) * 0.8 }"
          />
        </span>
        <span class="label" />
      </span>
    </template>
    <template v-else>
      <!-- The name is the column as it is drawn — the count over the bar, then the label under it ("8 · ’26") —
           followed by the words the label abbreviates ("2026"), so it starts with what is shown (WCAG 2.5.3). -->
      <component
        :is="still ? 'div' : 'button'"
        v-for="column in columns"
        :key="column.key"
        :type="still ? undefined : 'button'"
        :role="still ? 'img' : undefined"
        class="column flex min-w-0 flex-1 flex-col items-center gap-xs rounded-sm py-xxs"
        :disabled="still ? undefined : !column.count"
        :aria-label="t('profile.columnName', { count: count(column.count), label: column.label, name: column.name })"
        :data-testid="`${testid}.${column.key}`"
        @click="!still && $emit('pick', column.key)"
      >
        <!-- A fixed track: the count rides on top of its bar inside it. -->
        <span
          class="track w-full"
          :style="{ '--h': barScale(column.count) }"
        >
          <span
            class="count figures text-meta"
            :class="[column.key === lit ? 'text-accent-ink' : 'text-ink-muted', { arrive: arriving }]"
          >{{ column.count ? count(column.count) : '' }}</span>
          <span
            class="bar"
            :class="{ lit: column.key === lit, none: !column.count }"
          />
        </span>
        <!-- A space between the count and the label: drawn with nothing between them (the bar holds no text) they
             read as one word ("138" for one book in week 38), which the column's name cannot contain. A flex item
             of white space alone is not rendered, so the column stays as it is. -->
        {{ ' ' }}
        <span
          class="figures text-meta"
          :class="[column.key === lit ? 'text-accent-ink' : 'text-ink-faint', { arrive: arriving }]"
          aria-hidden="true"
        >{{ column.label }}</span>
      </component>
    </template>
  </div>
</template>

<style scoped>
.track {
  --columns-h: calc(var(--spacing-xxxl) + var(--spacing-md));
  position: relative;
  display: block;
  height: calc(var(--columns-h) + var(--text-meta--line-height) + var(--spacing-xs));
}
/* The count rides on top of its bar: the same height the bar shows (with the 2 px line for an
   empty one), moved by the bar's own transform so a frame lays nothing out. It uses `translate`
   so the arrival's `transform` (main.css) composes with it. */
.count {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  min-height: var(--text-meta--line-height);
  text-align: center;
  translate: 0 calc(-1 * (max(var(--h, 0) * var(--columns-h), var(--stroke-focus)) + var(--spacing-xs)));
  transition: translate var(--duration-standard) var(--ease-standard);
}
.column:not(:disabled):active {
  background: var(--color-fill);
}
/* A full-height bar scaled from its bottom edge, the bar's shape and radii at rest unchanged
   (the 2 px minimum is in `--h`, barScale). */
.bar {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  margin-inline: auto;
  width: 100%;
  max-width: var(--spacing-ml);
  height: var(--columns-h);
  transform-origin: bottom center;
  transform: scaleY(var(--h, 0));
  /* The vertical radius is pre-divided by the scale so the corners stay circular at rest. */
  border-radius: var(--radius-cover-sm) / calc(var(--radius-cover-sm) / var(--h, 1));
  background: var(--color-ink-faint);
  transition: transform var(--duration-standard) var(--ease-standard);
}
/* A bar of the loading wave: the quiet fill, swelling from a fifth of the chart to two thirds and back. */
.bar.waving {
  height: calc(var(--columns-h) * 2 / 3);
  transform: scaleY(1);
  background: var(--color-fill-strong);
  transform-origin: bottom;
  animation: column-wave var(--duration-wave) var(--ease-wave) calc((var(--wave, 0) - 1) * var(--duration-wave)) infinite;
}
@keyframes column-wave {
  0%,
  100% {
    transform: scaleY(0.3);
  }
  50% {
    transform: scaleY(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bar.waving {
    animation-name: none !important;
    transform: scaleY(0.5);
  }
}
/* Where a label will be: its line kept, empty (only the bars stand in while loading). */
.label {
  height: var(--text-meta--line-height);
}
.bar.none {
  width: var(--stroke-focus);
  height: var(--stroke-focus);
  transform: none;
  border-radius: var(--radius-pill);
  background: var(--color-ink-ghost);
}
.bar.lit {
  background: var(--color-accent);
}
</style>
