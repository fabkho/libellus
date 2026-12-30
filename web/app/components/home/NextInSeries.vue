<script setup lang="ts">
// "Next in your series" on Home (#167): started series (not Want to read alone) with an open next work,
// latest first (`started_series`), five plus "See all n" sheet (HomeNextSheet); rows mute via HomeNextMenu.
// Stays while anything is started or muted; kept on device, last on Home with UiListMotion/UiReveal.
import type { StartedSeries } from '~/data/enrich'
import { useLibraryStore } from '~/stores/library'
import { useSeriesStore } from '~/stores/series'

const { t } = useI18n()
const series = useSeriesStore()
const library = useLibraryStore()

const started = useSettled(() => startedOnHome(series.started))
const shown = computed(() => started.value.shown)
/** How many she muted: the section keeps its eyebrow while there are some, so they can be unmuted. */
const hidden = useSettled(() => series.muted.length)
const more = ref(false)
/** The sheet's lists follow her at once: a mute or an unmute is seen to happen in it, Home follows once it is gone. */
const sheetItems = computed(() => startedOnHome(series.started).all)
const menu = ref<StartedSeries | null>(null)
const menuOpen = ref(false)
function openMenu(item: StartedSeries) {
  menu.value = item
  menuOpen.value = true
}

// Asked when it mounts (Home shows it once the Library is there) and each time Home is shown again.
let justMounted = false
onMounted(() => {
  justMounted = true
  void series.loadStarted({ ifStale: true })
  void nextTick(() => (justMounted = false))
})
onActivated(() => {
  if (!justMounted) void series.loadStarted({ ifStale: true })
})
// A Book finished (or started) elsewhere: what is open in a series changes.
watch(
  () => library.finished.length + library.reading.length,
  () => void series.loadStarted(),
)
// The sheet closes when it has nothing to list: not more than the section shows, and nothing muted.
watch(
  () => started.value.more || hidden.value > 0,
  (hasSheet) => !hasSheet && (more.value = false),
)
</script>

<template>
  <UiReveal :show="shown.length > 0 || hidden > 0">
    <section
      data-testid="home.nextInSeries"
      data-page-reveal-item
    >
      <div class="flex h-(--size-touch) items-center justify-between">
        <h2 class="eyebrow">
          {{ t('series.next') }}
        </h2>
        <UiSeeAll
          v-if="started.more || hidden > 0"
          dialog
          :aria-label="t('series.seeMoreLabel', { count: started.all.length })"
          data-testid="home.nextMore"
          @click="more = true"
        >
          {{ t('series.seeAll', { count: started.all.length }) }}
        </UiSeeAll>
      </div>
      <UiListMotion
        tag="ul"
        :aria-label="t('series.next')"
      >
        <HomeNextRow
          v-for="item in shown"
          :key="`${item.series.id}:${item.next.workId ?? item.next.title}`"
          :item="item"
          testid="home.next"
          @more="openMenu"
        />
      </UiListMotion>
    </section>
    <HomeNextSheet
      v-model:open="more"
      :items="sheetItems"
      :muted="series.muted"
      @more="openMenu"
    />
    <HomeNextMenu
      v-model:open="menuOpen"
      :item="menu"
    />
  </UiReveal>
</template>
