<script setup lang="ts">
// Customization: every member's appearance and Home choices, kept on this device and usable
// offline. Appearance has the two-state Dark mode switch and Glass; Home has Reading cards
// (Accordion or Depth). Glass and Reading cards are drawn from the stores' option registries.
import { useGlassStore } from '~/stores/glass'
import { READING_LAYOUTS, useReadingLayoutStore, type ReadingLayout } from '~/stores/readingLayout'
import { useThemeStore } from '~/stores/theme'
import { GLASS_LEVELS, type GlassLevel } from '~/utils/glass'

definePageMeta({ layout: 'tabs', screen: 'customization', pushed: true })

const { t } = useI18n()
const router = useRouter()
const theme = useThemeStore()
const glass = useGlassStore()
const cards = useReadingLayoutStore()
useHead({ title: () => `${t('customization.title')} · ${t('app.name')}` })

function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/profile/settings')
}

const isDark = computed({
  get: () => theme.theme === 'dark',
  set: (dark: boolean) => dark !== (theme.theme === 'dark') && theme.toggle(),
})

const glassLevel = computed<GlassLevel>({
  get: () => glass.level,
  set: (level) => glass.set(level),
})
const glassOptions = computed(() =>
  GLASS_LEVELS.map((value) => ({ value, label: t(`customization.glassOption.${value}`) })),
)

const layout = computed<ReadingLayout>({
  get: () => cards.layout,
  set: (next) => {
    if (next === 'list') return
    cards.set(next)
  },
})
const layoutOptions = computed(() =>
  READING_LAYOUTS.map((value) => ({ value, label: t(`customization.readingLayoutOption.${value}`) })),
)

/** Back to this member's defaults: the device's appearance, Strong, and List (owner: Accordion). */
function reset() {
  theme.set(null)
  glass.set('strong')
  cards.reset()
}
</script>

<template>
  <div class="relative min-h-dvh pb-xl" data-testid="customization">
    <UiTopBar :back-label="t('customization.back')" back-testid="customization.back" @back="back" />

    <header class="px-screen pt-bar">
      <h1 class="text-large-title" data-testid="customization.title">{{ t('customization.title') }}</h1>
      <p class="mt-xs text-subhead text-ink-muted" data-testid="customization.intro">{{ t('customization.intro') }}</p>
    </header>

    <div class="flex flex-col gap-lg px-screen pt-lg">
      <section class="flex flex-col gap-sm" data-testid="customization.appearance">
        <h2 class="eyebrow" data-testid="customization.appearanceHeading">{{ t('customization.appearance') }}</h2>
        <UiRowGroup>
          <UiSwitchRow v-model="isDark" :icon="isDark ? 'moon' : 'sun'" :label="t('customization.theme')" testid="customization.theme" />

          <UiRow class="flex-wrap gap-y-sm py-sm" icon="stack" :label="t('customization.glass')" data-testid="customization.glassRow">
            <template #trailing>
              <UiSegmented
                v-model="glassLevel"
                class="ml-auto"
                compact
                :options="glassOptions"
                :label="t('customization.glass')"
                testid="customization.glass"
              />
            </template>
          </UiRow>
        </UiRowGroup>
      </section>

      <section class="flex flex-col gap-sm" data-testid="customization.home">
        <h2 class="eyebrow" data-testid="customization.homeHeading">{{ t('customization.home') }}</h2>
        <UiRowGroup>
          <UiRow class="flex-wrap gap-y-sm py-sm" icon="book" :label="t('customization.readingLayout')" data-testid="customization.readingLayoutRow">
            <template #trailing>
              <UiSegmented
                v-model="layout"
                class="ml-auto"
                compact
                :options="layoutOptions"
                :label="t('customization.readingLayout')"
                testid="customization.readingLayout"
              />
            </template>
          </UiRow>
        </UiRowGroup>
      </section>

      <UiButton tone="secondary" size="md" class="self-center" data-testid="customization.reset" @click="reset">
        {{ t('customization.reset') }}
      </UiButton>
    </div>
  </div>
</template>
