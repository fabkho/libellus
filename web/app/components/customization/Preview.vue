<script setup lang="ts">
import type { LibraryEntry } from '~/data/library'
import { pageCountOf, progressOf } from '~/data/progress'
import { PREVIEW_STATES, readingPreview, type PreviewAction, type PreviewState } from '~/utils/readingPreview'

const props = defineProps<{ entry?: LibraryEntry }>()
const { t, n } = useI18n()
const state = shallowRef<PreviewState>('reading')
const before = shallowRef<'start' | 'reading'>('reading')
const notice = shallowRef<'menuHint' | 'finishHint' | null>(null)
const sample = computed(() => props.entry && readingPreview(
  progressOf(props.entry.latestSession), pageCountOf(props.entry), state.value, before.value,
))

// Picking After update explicitly always starts from the actual read. Only Update
// from Just started should take the sample back to page zero on Undo.
function select(next: PreviewState) {
  state.value = next
  before.value = 'reading'
  notice.value = null
}

function act(action: PreviewAction) {
  notice.value = null
  if (action === 'update') {
    before.value = state.value === 'start' ? 'start' : 'reading'
    state.value = 'updated'
  } else if (action === 'undo') select(before.value)
  else notice.value = action === 'finish' ? 'finishHint' : 'menuHint'
}

defineExpose({ reset: () => select('reading') })
</script>

<template>
  <section aria-labelledby="reading-heading">
    <div class="flex flex-wrap items-center justify-between gap-x-sm" :class="!entry && 'mb-sm'">
      <h2 id="reading-heading" class="eyebrow flex gap-bar">
        {{ t('home.reading') }} <span v-if="entry">{{ n(1) }}</span>
      </h2>
      <label v-if="entry" class="picker relative ml-auto max-w-full text-caption font-medium text-accent-ink">
        <select
          :value="state"
          class="relative min-h-(--size-touch) max-w-full cursor-pointer appearance-none rounded-pill bg-transparent pr-xl pl-ms"
          :aria-label="t('customization.state')"
          data-testid="customization.state"
          @change="select(($event.target as HTMLSelectElement).value as PreviewState)"
        >
          <option v-for="value in PREVIEW_STATES" :key="value" :value="value" class="bg-surface text-ink">
            {{ t(`customization.stateOption.${value}`) }}
          </option>
        </select>
        <UiIcon name="down" :size="16" class="pointer-events-none absolute top-1/2 right-sm -translate-y-1/2" />
      </label>
    </div>
    <div aria-live="polite" aria-atomic="true">
      <ReadingCard v-if="entry && sample" :entry="entry" :preview="sample" scope="customization" eager @preview-action="act" />
      <p v-else class="text-subhead text-ink-muted" data-testid="customization.empty">{{ t('customization.empty') }}</p>
      <p v-if="notice" class="mt-sm text-caption text-ink-muted" data-testid="customization.notice">{{ t(`customization.${notice}`) }}</p>
    </div>
  </section>
</template>

<style scoped>
.picker::before {
  position: absolute;
  inset: calc((var(--size-touch) - var(--size-button-sm)) / 2) 0;
  border-radius: var(--radius-pill);
  background: var(--color-accent-soft);
  content: '';
}
</style>
