<script setup lang="ts">
import type { ReadingGalleryLayout } from '~/stores/readingLayout'
import { READING_LAYOUTS, useReadingLayoutStore } from '~/stores/readingLayout'
import { useLibraryStore } from '~/stores/library'
import type { IconName } from '#layers/ui/app/components/ui/Icon.vue'

const { t } = useI18n()
const library = useLibraryStore()
const cards = useReadingLayoutStore()
const entries = computed(() => library.reading.slice(0, 3))
const layout = computed<ReadingGalleryLayout>(() => cards.layout === 'depth' ? 'depth' : 'accordion')
const layoutOptions = computed(() =>
  READING_LAYOUTS.map(value => ({ value, icon: value as IconName, label: t(`customization.readingLayoutOption.${value}`) })),
)
</script>

<template>
  <section
    class="flex flex-col gap-sm"
    aria-labelledby="customization-reading-cards"
  >
    <h2
      id="customization-reading-cards"
      class="eyebrow"
    >
      {{ t('customization.readingLayout') }}
    </h2>
    <div
      class="flex flex-col gap-sm rounded-lg bg-surface-raised p-md edge-faint"
      data-testid="customization.preview"
    >
      <UiIconSegments
        :options="layoutOptions"
        :value="cards.layout === 'list' ? null : cards.layout"
        labelledby="customization-reading-cards"
        testid="customization.readingLayout"
        @choose="cards.set"
      />
      <div
        v-if="entries.length"
        class="mt-sm"
      >
        <template v-if="entries.length > 1">
          <HomeReadingGallery
            v-if="cards.layout !== 'list'"
            :entries="entries"
            :layout="layout"
            :friends="{}"
            preview
          />
          <div
            v-else
            class="flex flex-col gap-sm"
            data-testid="customization.previewList"
          >
            <ReadingCard
              v-for="entry in entries"
              :key="entry.id"
              :entry="entry"
              scope="customization"
              preview
            />
          </div>
        </template>
        <ReadingCard
          v-else-if="entries[0]"
          :entry="entries[0]"
          scope="customization"
          preview
          eager
        />
        <p
          v-if="entries.length === 1"
          class="mt-sm text-subhead text-ink-muted"
          data-testid="customization.empty"
        >
          {{ t('customization.single') }}
        </p>
      </div>
      <p
        v-else
        class="py-sm text-subhead text-ink-muted"
        data-testid="customization.empty"
      >
        {{ t('customization.empty') }}
      </p>
    </div>
  </section>
</template>
