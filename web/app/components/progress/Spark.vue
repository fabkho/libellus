<script setup lang="ts">
// How a read went day by day (issue #68, direction D): one bar per day, oldest left, today right in the lamp colour, a day without reading a dot; small on Home's card (two weeks beside the pace) and large on the book page (three weeks with day letters). Bars scale to the best day in view; decorative on the card (the pace says it in words), on the book page an image with `label`.
import type { DayAmount } from '~/data/progressDays'
import { parseDay } from '~/utils/dates'
import { dateFormat } from '~/utils/intl'

const props = withDefaults(defineProps<{ amounts: readonly DayAmount[]; size?: 'sm' | 'lg'; label?: string }>(), {
  size: 'sm',
  label: undefined,
})

const { locale } = useI18n()

/** A read day is never drawn thinner than this share of the bar's height (it was a 2 px minimum height before). */
const MIN_BAR = 0.1

const bars = computed(() => {
  const top = Math.max(...props.amounts.map((a) => a.amount), 1)
  const letter = dateFormat(locale.value, { weekday: 'narrow' })
  return props.amounts.map((a, i) => ({
    ...a,
    today: i === props.amounts.length - 1,
    height: a.amount ? Math.max(a.amount / top, MIN_BAR) : 0,
    letter: letter.format(parseDay(a.day)),
  }))
})
</script>

<template>
  <div
    class="spark"
    :class="size"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : 'true'"
  >
    <span
      v-for="bar in bars"
      :key="bar.day"
      class="col"
      :data-amount="bar.amount"
    >
      <span
        class="bar"
        :class="{ today: bar.today, none: !bar.amount }"
        :style="{ '--h': bar.height }"
      />
      <span
        v-if="size === 'lg'"
        class="letter figures"
        :class="bar.today ? 'text-accent' : 'text-ink-ghost'"
        aria-hidden="true"
      >{{ bar.letter }}</span>
    </span>
  </div>
</template>

<style scoped>
.spark {
  display: flex;
  align-items: flex-end;
  gap: var(--spacing-xxs);
}
.col {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: var(--spacing-xs);
}
.sm {
  --spark-h: var(--spacing-ml);
}
.sm .col {
  flex: 0 0 var(--spacing-xs);
}
.lg {
  --spark-h: var(--spacing-xxl);
}
.lg .col {
  max-width: var(--spacing-ml);
}
.bar {
  width: 100%;
  height: var(--spark-h);
  transform-origin: bottom center;
  transform: scaleY(var(--h));
  border-radius: var(--radius-pill);
  background: var(--color-ink-ghost);
  transition: transform var(--duration-standard) var(--ease-standard);
}
.lg .bar {
  border-radius: var(--radius-cover-sm);
}
.bar.none {
  width: var(--stroke-focus);
  height: var(--stroke-focus);
  transform: none;
}
/* Today, read or not yet, is the lit one. */
.bar.today {
  background: var(--color-accent);
}
.letter {
  font-size: var(--text-eyebrow);
  line-height: var(--text-eyebrow--line-height);
}
</style>
