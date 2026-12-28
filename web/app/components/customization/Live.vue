<script setup lang="ts">
import type { ReadingGalleryLayout } from '~/stores/readingLayout'
import { useLibraryStore } from '~/stores/library'
import { useReadingLayoutStore } from '~/stores/readingLayout'
import type { LibraryEntry } from '~/data/library'

const { t, n } = useI18n()
const library = useLibraryStore()
const cards = useReadingLayoutStore()
const entries = computed(() => library.reading.slice(0, 3))
const layout = computed<ReadingGalleryLayout>(() => cards.layout === 'depth' ? 'depth' : 'accordion')
const layoutLabel = computed(() => cards.layout === 'list' ? t('customization.list') : t(`customization.readingLayoutOption.${cards.layout}`))
</script>

<template>
  <section aria-labelledby="customization-reading" data-testid="customization.preview">
    <div class="mb-sm flex items-center justify-between gap-sm">
      <h3 id="customization-reading" class="eyebrow">{{ t('home.reading') }}</h3>
      <span v-if="entries.length" class="eyebrow" data-testid="customization.readingCount">{{ n(entries.length) }}</span>
    </div>
    <p class="mb-sm text-caption text-ink-muted" data-testid="customization.previewLabel">
      {{ t('customization.preview') }} · {{ layoutLabel }}
    </p>
    <template v-if="entries.length > 1">
      <HomeReadingGallery
        v-if="cards.layout !== 'list'"
        :entries="entries"
        :layout="layout"
        :friends="{}"
        preview
      />
      <div v-else class="flex flex-col gap-sm" data-testid="customization.previewList">
        <ReadingCard v-for="entry in entries" :key="entry.id" :entry="entry" scope="customization" preview />
      </div>
    </template>
    <ReadingCard v-else-if="entries[0]" :entry="entries[0]" scope="customization" preview eager />
    <p v-if="entries.length < 2" class="text-subhead text-ink-muted" data-testid="customization.empty">
      {{ t(entries.length ? 'customization.single' : 'customization.empty') }}
    </p>
  </section>
</template>
