<script setup lang="ts">
import { useHomeReadingStatsStore } from '~/stores/homeReadingStats'
import { isoDay } from '~/utils/dates'
import { numberFormat } from '~/utils/intl'
import { homeStatItems } from '~/utils/readingGoalSurfaces'
import { pageRevealActive } from '~/utils/pageReveal'

const props = defineProps<{ now: Date }>()
const { t, locale } = useI18n()
const store = useHomeReadingStatsStore()
const today = computed(() => isoDay(props.now))

watch([() => store.heroKey, () => props.now], (_, __, onCleanup) => {
  const request = new AbortController()
  onCleanup(() => request.abort())
  void store.loadHero(today.value, request.signal)
}, { immediate: true })

const items = computed(() => {
  const stats = store.statsFor(today.value)
  return stats ? homeStatItems(stats, props.now.getDay()) : []
})

// The labels play their arrival once, when they come in while this header is on screen;
// a header that opens with them already there (a tab switch back to Home) simply shows them.
const animateFirst = !items.value.length
</script>

<template>
  <!-- The one-line placeholder holds the stats' line height and the header's flex gap holds the
       rest, so the labels arriving (or never coming) move nothing below the greeting. A second
       line, when a narrow phone or a long German label wraps, still grows the header naturally. -->
  <TransitionGroup
    v-if="items.length"
    tag="ul"
    :appear="animateFirst"
    :name="pageRevealActive ? 'none' : 'stat'"
    class="m-0 flex list-none flex-wrap gap-x-inset gap-y-xxs p-0 text-footnote text-ink-muted"
    role="list"
    :aria-label="t('home.stats.label')"
    data-testid="home.stats"
  >
    <li
      v-for="({ kind, count }, index) in items"
      :key="kind"
      :data-stat="kind"
      :style="{ '--stat-index': index }"
      data-page-reveal-item
    >
      <i18n-t
        :keypath="`home.stats.${kind}`"
        :plural="count"
        scope="global"
      >
        <template #number>
          <span class="figures tabular-nums text-ink">{{ numberFormat(locale).format(count) }}</span>
        </template>
      </i18n-t>
    </li>
  </TransitionGroup>
  <div
    v-else
    class="h-(--text-footnote--line-height)"
    aria-hidden="true"
  />
</template>

<style scoped>
/* Quiet arrival: fade and rise the last `xs`, staggered by index over `quick` steps (docs/MOTION.md). */
.stat-enter-active {
  animation: stat-label-in var(--duration-standard) var(--ease-standard) calc(var(--stat-index, 0) * var(--duration-quick)) both;
}
@keyframes stat-label-in {
  from {
    opacity: 0;
    transform: translateY(var(--spacing-xs));
  }
}

/* Reduce Motion: no wait and nothing travels; main.css cuts the animation to its end. */
@media (prefers-reduced-motion: reduce) {
  .stat-enter-active {
    animation-delay: 0s;
  }
}
</style>
