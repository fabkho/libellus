<script setup lang="ts">
import { useAccentStore } from '~/stores/accent'
import { useBookTitlesStore } from '~/stores/bookTitles'
import { useGlassStore } from '~/stores/glass'
import { useLibraryStore } from '~/stores/library'
import { READING_LAYOUTS, useReadingLayoutStore } from '~/stores/readingLayout'
import { useThemeStore } from '~/stores/theme'
import { BOOK_TITLE_FONTS } from '~/utils/bookTitles'
import { GLASS_LEVELS } from '~/utils/glass'

definePageMeta({ layout: 'tabs', screen: 'customization', pushed: true })

const { t } = useI18n()
const router = useRouter()
const theme = useThemeStore()
const glass = useGlassStore()
const cards = useReadingLayoutStore()
const accent = useAccentStore()
const titles = useBookTitlesStore()
const library = useLibraryStore()
const preview = useTemplateRef('preview')
const entry = computed(() => library.reading[0])
useHead({ title: () => `${t('customization.title')} · ${t('app.name')}` })
onMounted(() => library.load({ ifStale: true }))

function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/profile/settings')
}

function options<T extends string>(kind: string, values: readonly T[]) {
  return computed(() => values.map(value => ({ value, label: t(`customization.${kind}Option.${value}`) })))
}
const glassOptions = options('glass', GLASS_LEVELS)
const layoutOptions = options('readingLayout', READING_LAYOUTS)
const titleOptions = options('titles', BOOK_TITLE_FONTS)

function reset() {
  theme.set(null)
  accent.reset()
  glass.set('strong')
  cards.reset()
  titles.reset()
  preview.value?.reset()
}
</script>

<template>
  <div class="relative min-h-dvh pb-xl" data-testid="customization">
    <UiTopBar :back-label="t('customization.back')" back-testid="customization.back" @back="back">
      <template #trailing>
        <button
          type="button"
          class="glass edge flex min-h-(--size-touch) items-center gap-sm rounded-pill px-ms text-caption font-medium shadow-float"
          :aria-label="theme.theme === 'dark' ? t('customization.toLight') : t('customization.toDark')"
          data-testid="customization.theme"
          @click="theme.toggle()"
        >
          <UiIcon :name="theme.theme === 'dark' ? 'moon' : 'sun'" :size="17" />
          {{ t(`customization.${theme.theme}`) }}
        </button>
      </template>
    </UiTopBar>

    <div class="flex flex-col gap-ms px-screen pt-ms">
      <h1 class="text-large-title wrap-anywhere" data-testid="customization.title">{{ t('customization.title') }}</h1>
      <CustomizationAccent />
      <CustomizationTiles
        kind="glass"
        :label="t('customization.glass')"
        :options="glassOptions"
        :model-value="glass.level"
        @update:model-value="glass.set"
      />
      <CustomizationTiles
        kind="readingLayout"
        :label="t('customization.readingLayout')"
        :options="layoutOptions"
        :model-value="cards.layout"
        @update:model-value="cards.set"
      />
      <CustomizationPreview
        v-if="entry || library.loaded || library.loadError"
        :key="entry?.id"
        ref="preview"
        :entry="entry"
        :class="entry && '-mt-ms'"
      />
      <CustomizationTiles
        kind="titles"
        :label="t('customization.titles')"
        :options="titleOptions"
        :model-value="titles.font"
        :sample-title="entry?.book.title ?? t('customization.sampleTitle')"
        @update:model-value="titles.set"
      />
      <UiButton tone="plain" size="md" class="-mt-xs self-center" data-testid="customization.reset" @click="reset">
        <UiIcon name="history" :size="16" />
        {{ t('customization.reset') }}
      </UiButton>
    </div>
  </div>
</template>
