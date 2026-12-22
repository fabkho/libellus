<script setup lang="ts">
import { useHomeReadingStatsStore } from '~/stores/homeReadingStats'
import { isoDay } from '~/utils/dates'
import { numberFormat } from '~/utils/intl'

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
  if (!stats) return []
  const { pagesToday, streakDays, finishedToday, goalPages } = stats
  const remaining = goalPages === null ? 0 : goalPages - pagesToday
  const line: { kind: 'remaining' | 'pages' | 'streak' | 'finished' | 'finishedMany'; count: number }[] = []
  if (remaining > 0) line.push({ kind: 'remaining', count: remaining })
  else if (pagesToday > 0) line.push({ kind: 'pages', count: pagesToday })
  if (streakDays >= 2) line.push({ kind: 'streak', count: streakDays })
  if (line.length < 2 && finishedToday > 0) {
    line.push({ kind: finishedToday === 1 ? 'finished' : 'finishedMany', count: finishedToday })
  }
  return line
})
</script>

<template>
  <ul
    v-if="items.length"
    class="m-0 flex list-none flex-wrap gap-x-inset gap-y-xxs p-0 text-footnote text-ink-muted"
    role="list"
    :aria-label="t('home.stats.label')"
    data-testid="home.stats"
  >
    <li v-for="{ kind, count } in items" :key="kind" :data-stat="kind">
      <i18n-t :keypath="`home.stats.${kind}`" :plural="count" scope="global">
        <template #number><span class="figures tabular-nums text-ink">{{ numberFormat(locale).format(count) }}</span></template>
      </i18n-t>
    </li>
  </ul>
</template>
