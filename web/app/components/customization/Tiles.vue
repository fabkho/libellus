<script setup lang="ts" generic="T extends string">
// The current layout can be the unlisted member default. Emit only one of the
// options, without adding a hidden radio for that default.
defineProps<{
  kind: 'glass' | 'readingLayout' | 'titles'
  label: string
  options: readonly { value: T; label: string }[]
  modelValue: string
  sampleTitle?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const uid = useId()
</script>

<template>
  <section class="flex flex-col gap-sm">
    <h2 :id="uid" class="eyebrow">{{ label }}</h2>
    <div class="tiles grid gap-sm" role="radiogroup" :aria-labelledby="uid" :data-testid="`customization.${kind}`">
      <label
        v-for="{ value, label: caption } in options"
        :key="value"
        class="tile relative flex min-w-0 items-center justify-center rounded-md text-center text-caption font-medium"
        :class="[
          kind === 'readingLayout' ? 'layout gap-xs' : 'sample flex-col',
          modelValue === value ? 'selected bg-accent-soft text-accent-ink' : 'bg-surface-raised text-ink-muted edge-faint',
        ]"
      >
        <input
          type="radio"
          class="absolute inset-0 z-10 size-full cursor-pointer opacity-0"
          :name="uid"
          :checked="modelValue === value"
          :value="value"
          :data-testid="`customization.${kind}.${value}`"
          @change="emit('update:modelValue', value)"
        />
        <span v-if="kind === 'glass'" class="glass-sample" :class="`glass-${value}`" aria-hidden="true">
          <span class="lens" />
        </span>
        <span
          v-else-if="kind === 'titles'"
          class="block w-full truncate"
          :class="value === 'serif' ? 'font-serif text-book-title' : 'font-sans text-callout'"
          aria-hidden="true"
        >{{ sampleTitle }}</span>
        <svg v-else class="h-lg w-auto shrink-0" viewBox="0 0 88 68" aria-hidden="true" stroke-linecap="round">
          <template v-if="value === 'accordion'">
            <rect x="3" y="7" width="54" height="54" rx="6" fill="var(--color-surface)" stroke="var(--color-hairline-strong)" />
            <rect x="8" y="14" width="19" height="29" rx="2" fill="var(--color-cloth4)" />
            <circle cx="20" cy="24" r="5" fill="var(--color-cloth-ink)" />
            <path d="M33 21h17m-17 6h12" stroke="var(--color-ink)" stroke-width="3" />
            <path d="M9 51h42" stroke="var(--color-ink-faint)" stroke-width="3" />
            <path d="M9 51h18" stroke="var(--color-accent)" stroke-width="3" />
            <g v-for="(cloth, i) in ['var(--color-cloth2)', 'var(--color-cloth5)']" :key="cloth" :transform="`translate(${61 + i * 14} 7)`">
              <rect width="11" height="54" rx="4" :fill="cloth" />
              <path d="M5.5 8v22m0 13v3" stroke="var(--color-cloth-ink)" stroke-width="2" />
            </g>
          </template>
          <template v-else>
            <rect x="4" y="13" width="26" height="37" rx="2" fill="var(--color-cloth2)" />
            <rect x="58" y="13" width="26" height="37" rx="2" fill="var(--color-cloth5)" />
            <rect x="18" y="3" width="52" height="56" rx="6" fill="var(--color-surface)" stroke="var(--color-hairline-strong)" />
            <rect x="31" y="8" width="26" height="38" rx="2" fill="var(--color-cloth4)" />
            <circle cx="46" cy="19" r="5.5" fill="var(--color-cloth-ink)" />
            <path d="M30 52h28" stroke="var(--color-ink)" stroke-width="3" />
            <circle cx="44" cy="65" r="2" fill="var(--color-accent)" />
          </template>
        </svg>
        <span class="min-w-0 max-w-full wrap-anywhere">{{ caption }}</span>
        <span v-if="modelValue === value" class="tick absolute grid size-md place-items-center rounded-pill bg-accent text-on-ink" aria-hidden="true">
          <UiIcon name="check" :size="13" bold />
        </span>
      </label>
    </div>
  </section>
</template>

<style scoped>
.tiles { grid-template-columns: repeat(auto-fit, minmax(min(100%, 6rem), 1fr)); }
.tile.selected { box-shadow: inset 0 0 0 var(--stroke-icon) var(--color-accent); }
.tile:has(:focus-visible) {
  outline: var(--stroke-focus) solid var(--color-accent-ink);
  outline-offset: var(--spacing-xxs);
}
.sample {
  min-height: calc(var(--size-touch) + var(--spacing-lg));
  gap: calc(var(--spacing-sm) - var(--spacing-xxs));
  padding: var(--spacing-sm) var(--spacing-lg);
}
.sample .tick { top: var(--spacing-sm); right: var(--spacing-sm); }
@media (width < 24rem) {
  .sample .font-serif { font-size: var(--text-input); }
}
.layout {
  min-height: var(--size-touch);
  padding: var(--spacing-xxs) var(--spacing-xl) var(--spacing-xxs) var(--spacing-sm);
}
.layout .tick { right: var(--spacing-ms); }

/* Blur a clipped copy of the art, not the backdrop. Even with Glass off the
   other two samples must still show what their lenses do. */
.glass-sample {
  --art: radial-gradient(circle at 26% 36%, var(--color-highlight-lamp) var(--spacing-sm), transparent calc(var(--spacing-sm) + var(--stroke-rule))),
    radial-gradient(circle at 74% 62%, var(--color-highlight-sky) var(--spacing-sm), transparent var(--spacing-bar));
  --base: var(--color-surface-raised);
  position: relative;
  width: calc(var(--size-touch) + var(--spacing-xxs));
  height: calc(var(--spacing-lg) + var(--spacing-xxs));
  background: var(--art);
}
.selected .glass-sample { --base: color-mix(in srgb, var(--color-accent-soft), var(--color-surface)); }
.lens, .lens::after {
  position: absolute;
  inset: var(--spacing-xs) 0;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--base);
}
.lens::before {
  position: absolute;
  inset: calc(-1 * var(--spacing-xs)) 0;
  background: var(--art);
  filter: blur(calc(var(--blur-veil) * 0.7));
  content: '';
}
.lens::after {
  inset: 0;
  background: var(--color-veil);
  box-shadow: inset 0 0 0 var(--stroke-rule) var(--color-hairline-strong);
  content: '';
}
.glass-medium .lens::before { filter: blur(var(--spacing-xxs)); }
.glass-medium .lens::after { background: color-mix(in srgb, var(--color-veil) 85%, transparent); }
.glass-off .lens::before { display: none; }
.glass-off .lens::after { background: var(--color-surface-raised); }
</style>
