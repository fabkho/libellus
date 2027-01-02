<script setup lang="ts">
// The shell's recoverable Book failure: a chunk that did not load offers Retry, a missing/unsupported
// Book address says so. It never navigates to an old page and owns no history entry.
import type { BookSheetFailure } from '~/utils/bookSheet'

const props = defineProps<{ failure: BookSheetFailure }>()
const emit = defineEmits<{
  retry: []
  dismiss: []
}>()
const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')

function focusAction() {
  void nextTick(() => {
    root.value?.querySelector<HTMLElement>('[data-action]')?.focus({ preventScroll: true })
  })
}
onMounted(focusAction)
watch(() => props.failure.kind, focusAction)

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  emit('dismiss')
}
</script>

<template>
  <div
    ref="root"
    class="screen-bottom fixed inset-x-0 z-50 mx-auto w-full max-w-(--size-max-content) px-md pb-md"
    @keydown="onKey"
  >
    <div
      class="glass edge flex items-start gap-sm rounded-xl bg-surface-raised p-md shadow-float"
      role="alert"
      data-testid="book.sheetError"
      :data-kind="failure.kind"
    >
      <div class="min-w-0 flex-1">
        <p class="eyebrow">
          {{ t(failure.kind === 'missing' ? 'book.missingTitle' : 'book.errorTitle') }}
        </p>
        <p class="mt-xs text-subhead text-ink-muted">
          {{ t(failure.kind === 'missing' ? 'book.missing' : 'book.error') }}
        </p>
      </div>
      <div class="flex shrink-0 flex-col items-end gap-xs">
        <UiButton
          v-if="failure.kind === 'chunk'"
          tone="primary"
          size="sm"
          data-action
          data-testid="book.sheetError.retry"
          @click="emit('retry')"
        >
          {{ t('book.retry') }}
        </UiButton>
        <UiButton
          v-else
          tone="secondary"
          size="sm"
          data-action
          data-testid="book.sheetError.close"
          @click="emit('dismiss')"
        >
          {{ t('common.close') }}
        </UiButton>
        <UiButton
          v-if="failure.kind === 'chunk'"
          tone="plain"
          size="sm"
          data-testid="book.sheetError.close"
          @click="emit('dismiss')"
        >
          {{ t('common.close') }}
        </UiButton>
      </div>
    </div>
  </div>
</template>
