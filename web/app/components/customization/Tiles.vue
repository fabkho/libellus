<script setup lang="ts" generic="T extends string">
// Glass and Book titles option tiles; the shared UiChoiceTiles keeps the group keyboard-accessible.
const props = defineProps<{
  kind: 'glass' | 'titles'
  label: string
  options: readonly { value: T; label: string }[]
  modelValue: string
  sampleTitle?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const uid = useId()
const selected = computed(() => props.modelValue as T)
const choices = computed(() =>
  props.options.map(option => ({ ...option, testid: `customization.${props.kind}.${option.value}` })),
)
</script>

<template>
  <section class="flex flex-col gap-sm">
    <h2
      :id="uid"
      class="eyebrow"
    >
      {{ label }}
    </h2>
    <UiChoiceTiles
      :options="choices"
      :model-value="selected"
      :labelledby="uid"
      :testid="`customization.${kind}`"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <template #option="{ option, selected: chosen }">
        <span
          v-if="kind === 'glass'"
          class="glass-sample"
          :class="[`glass-${option.value}`, { selected: chosen }]"
          aria-hidden="true"
        >
          <span class="lens" />
        </span>
        <span
          v-else-if="kind === 'titles'"
          class="block w-full truncate"
          :class="option.value === 'serif' ? 'font-serif text-book-title' : 'font-sans text-callout'"
          aria-hidden="true"
        >{{ sampleTitle }}</span>
      </template>
    </UiChoiceTiles>
  </section>
</template>

<style scoped>
@media (width < 24rem) {
  .font-serif { font-size: var(--text-input); }
}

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
.glass-sample.selected { --base: color-mix(in srgb, var(--color-accent-soft), var(--color-surface)); }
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
