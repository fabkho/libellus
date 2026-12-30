<script setup lang="ts">
// Owner-only Book opening preference: the new detail sheet or the old Book page.
import { useBookPresentation } from '~/composables/useBookPresentation'
import { BOOK_PRESENTATION_MODES, type BookPresentationMode } from '~/utils/bookPresentation'

const { t } = useI18n()
const uid = useId()
const { isOwner, mode, setMode } = useBookPresentation()
const options = computed(() =>
  BOOK_PRESENTATION_MODES.map((value): { value: BookPresentationMode; label: string } => ({
    value,
    label: t(`customization.bookOpenOption.${value}`),
  })),
)
</script>

<template>
  <section
    v-if="isOwner"
    class="flex flex-col gap-sm"
    data-testid="customization.bookOpenSection"
  >
    <h2
      :id="uid"
      class="eyebrow"
    >
      {{ t('customization.bookOpen') }}
    </h2>
    <UiChoiceTiles
      :options="options"
      :model-value="mode"
      :labelledby="uid"
      testid="customization.bookOpen"
      @update:model-value="setMode"
    />
  </section>
</template>
