<script setup lang="ts">
import { useAccentStore } from '~/stores/accent'
import { ACCENTS } from '~/utils/accent'

const accent = useAccentStore()
const { t } = useI18n()
</script>

<template>
  <section>
    <h2
      id="accent-heading"
      class="eyebrow mb-sm"
    >
      {{ t('customization.accent') }}
    </h2>
    <div
      class="palette"
      role="group"
      aria-labelledby="accent-heading"
    >
      <button
        v-for="(hex, name) in ACCENTS"
        :key="name"
        type="button"
        class="swatch relative grid min-h-(--size-touch) place-items-center rounded-pill"
        :style="{ '--swatch': hex }"
        :aria-label="t(`customization.accentOption.${name}`)"
        :aria-pressed="accent.hex === hex"
        :data-testid="`customization.accent.${name}`"
        @click="accent.set(hex)"
      >
        <UiIcon
          name="check"
          :size="19"
          bold
          class="check absolute text-surface-stage"
        />
      </button>
      <label
        class="picker relative flex min-h-(--size-touch) items-center justify-center gap-sm rounded-pill px-ms text-ink-muted"
        :style="{ '--picked': accent.hex }"
      >
        <span
          class="figures text-footnote"
          data-testid="customization.accent.hex"
        >{{ accent.hex.toUpperCase() }}</span>
        <UiIcon
          name="pencil"
          :size="15"
          class="text-ink-faint"
        />
        <input
          type="color"
          class="absolute inset-0 size-full cursor-pointer opacity-0"
          :aria-label="t('customization.accentOption.custom')"
          :value="accent.hex"
          data-testid="customization.accent.custom"
          @input="accent.set(($event.target as HTMLInputElement).value)"
        >
      </label>
    </div>
  </section>
</template>

<style scoped>
/* Wrap the picker before shrinking a target, including with larger text. */
.palette { display: flex; flex-wrap: wrap; align-items: center; row-gap: var(--spacing-xs); }
.swatch { flex: 1 0 var(--size-touch); }
.picker { flex: 1 0 auto; }

.swatch::before {
  --shade: color-mix(in srgb, var(--color-surface-stage) 32%, transparent);
  --shine: color-mix(in srgb, var(--color-cloth-ink) 45%, transparent);
  --shadow: inset calc(-1 * var(--spacing-xxs)) calc(-1 * var(--spacing-xs)) var(--spacing-xs) var(--shade),
    inset var(--spacing-xxs) var(--spacing-xxs) var(--spacing-xs) var(--shine),
    0 var(--spacing-xxs) var(--spacing-sm) var(--shade);
  width: calc(var(--size-touch) - var(--spacing-bar));
  aspect-ratio: 1;
  border-radius: inherit;
  background:
    radial-gradient(circle at 32% 26%, var(--color-cloth-ink), var(--shine) 20%, transparent 43%),
    radial-gradient(circle at 72% 82%, var(--shade), transparent 58%), var(--swatch);
  /* Keep the same shadow order so the ring fades without morphing the inset shading. */
  box-shadow: 0 0 0 transparent, 0 0 0 transparent, var(--shadow);
  content: '';
}

.swatch[aria-pressed='true']::before {
  box-shadow: 0 0 0 var(--stroke-focus) var(--color-surface),
    0 0 0 calc(var(--stroke-focus) + var(--stroke-icon)) var(--color-accent), var(--shadow);
}
.swatch[aria-pressed='false'] .check { opacity: 0; }

@media (prefers-reduced-motion: no-preference) {
  .swatch, .picker {
    --handoff: var(--duration-instant) var(--ease-standard);
    transition: transform var(--duration-instant) var(--ease-standard);
  }
  .swatch[aria-pressed='true'] { --handoff: var(--duration-quick) var(--ease-standard); }
  .swatch::before { transition: box-shadow var(--handoff); }
  .check { transition: opacity var(--handoff), transform var(--handoff); }
  .swatch[aria-pressed='false'] .check { transform: scale(0.8); }
  .swatch:active, .picker:active { transform: scale(0.97); }
}
@media (hover: hover) {
  .swatch:hover, .picker:hover { background-color: var(--color-fill); }
}

.picker { box-shadow: inset 0 0 0 var(--stroke-rule) var(--color-hairline); }
.palette:not(:has([aria-pressed='true'])) .picker {
  box-shadow: inset 0 0 0 var(--stroke-icon) var(--color-accent), inset 0 calc(-1 * var(--spacing-xs)) 0 var(--picked);
}
.picker:has(:focus-visible) {
  outline: var(--stroke-focus) solid var(--color-accent-ink);
  outline-offset: var(--spacing-xxs);
}
</style>
