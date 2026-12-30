<script setup lang="ts">
import { useBookPresentation } from '~/composables/useBookPresentation'

const dev = import.meta.dev
const { page, toggle } = useBookPresentation()
</script>

<template>
  <aside
    v-if="dev"
    class="glass edge flex items-center justify-between gap-sm rounded-pill px-sm py-xs shadow-float"
    data-testid="dev.bookPresentation"
  >
    <span class="flex min-w-0 flex-col">
      <span class="eyebrow">DEV · Book open</span>
      <span class="truncate text-caption text-ink-muted">
        {{ page ? 'Astra page morph · old page design' : 'Current sheet morph · new sheet design' }}
      </span>
    </span>
    <button
      type="button"
      role="switch"
      :aria-checked="page"
      aria-label="Switch Book opening between current sheet morph and Astra page morph"
      class="edge flex min-h-(--size-touch) shrink-0 items-center gap-xs rounded-pill bg-surface-raised px-ms text-caption font-medium"
      data-testid="dev.bookPresentation.toggle"
      @click="toggle"
    >
      <span>{{ page ? 'Astra page' : 'Current sheet' }}</span>
      <span class="text-ink-faint">Switch</span>
    </button>
  </aside>
</template>
