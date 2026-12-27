<script setup lang="ts">
// Customization: every member's appearance and Home choices, kept on this device and usable
// offline. Theme (System, Light, Dark), Glass (Strong, Medium, Off) and Reading cards (List,
// Accordion, Depth) are shown from the stores' own option registries; a future variant is one
// more entry in its constant and a localized label, not another hard-coded control.
import { useGlassStore } from '~/stores/glass'
import { READING_LAYOUTS, useReadingLayoutStore, type ReadingLayout } from '~/stores/readingLayout'
import { useThemeStore } from '~/stores/theme'
import { GLASS_LEVELS, type GlassLevel } from '~/utils/glass'
import {
  THEME_PREFERENCES,
  optionFromPreference,
  preferenceFromOption,
  type ThemePreferenceOption,
} from '~/utils/theme'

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

const themeChoice = computed<ThemePreferenceOption>({
  get: () => optionFromPreference(theme.preference),
  set: (next) => theme.set(preferenceFromOption(next)),
})
const themeOptions = computed(() =>
  THEME_PREFERENCES.map((value) => ({ value, label: t(`customization.themeOption.${value}`) })),
)

const glassLevel = computed<GlassLevel>({
  get: () => glass.level,
  set: (level) => glass.set(level),
})
const glassOptions = computed(() =>
  GLASS_LEVELS.map((value) => ({ value, label: t(`customization.glassOption.${value}`) })),
)

const layout = computed<ReadingLayout>({
  get: () => cards.layout,
  set: (next) => cards.set(next),
})
const layoutOptions = computed(() =>
  READING_LAYOUTS.map((value) => ({ value, label: t(`customization.readingLayoutOption.${value}`) })),
)

/** Back to this member's defaults: System, Strong, and List (owner: Accordion). */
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
          <UiRow class="flex-wrap gap-y-sm py-sm" icon="sun" :label="t('customization.theme')" data-testid="customization.themeRow">
            <template #trailing>
              <UiSegmented
                v-model="themeChoice"
                class="ml-auto"
                compact
                :options="themeOptions"
                :label="t('customization.theme')"
                testid="customization.theme"
              />
            </template>
          </UiRow>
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
