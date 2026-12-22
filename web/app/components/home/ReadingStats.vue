<script setup lang="ts">
import { useHomeReadingStatsStore } from '~/stores/homeReadingStats'
import { isoDay } from '~/utils/dates'
import { numberFormat } from '~/utils/intl'
import { homeStatItems } from '~/utils/readingGoalSurfaces'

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
