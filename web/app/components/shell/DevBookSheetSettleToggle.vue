<script setup lang="ts">
import { useBookSettle } from '~/composables/useBookSheetSettle'
import type { BookSettleMode } from '~/utils/bookSheetSettle'

const dev = import.meta.dev
const { mode, options, setMode } = useBookSettle()

const LABELS: Record<BookSettleMode, string> = {
  calm: 'Calm',
  soft: 'Soft bounce',
  spring: 'Springy',
}

const HINTS: Record<BookSettleMode, string> = {
  calm: 'Short settle · 4 px tip',
  soft: 'Small overshoot · one quiet rebound',
  spring: 'Bigger drop · noticeable rebound',
}
</script>

<template>
  <aside
    v-if="dev"
    class="glass edge flex flex-wrap items-center justify-between gap-sm rounded-pill px-sm py-xs shadow-float"
    data-testid="dev.bookSettle"
  >
    <span class="flex min-w-0 flex-col">
      <span class="eyebrow">DEV · Sheet settle bounce</span>
      <span class="truncate text-caption text-ink-muted">{{ HINTS[mode] }}</span>
    </span>
    <div class="edge flex shrink-0 items-center gap-xxs rounded-pill bg-surface-raised p-xxs" role="radiogroup" aria-label="Book sheet settle animation">
      <button
        v-for="option in options"
        :key="option"
        type="button"
        role="radio"
        :aria-checked="mode === option"
        :class="mode === option ? 'bg-accent text-accent-ink' : 'text-ink-muted'"
        class="min-h-(--size-touch) rounded-pill px-ms text-caption font-medium"
        :data-testid="`dev.bookSettle.option.${option}`"
        @click="setMode(option)"
      >
        {{ LABELS[option] }}
      </button>
    </div>
  </aside>
</template>
