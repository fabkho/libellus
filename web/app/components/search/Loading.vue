<script setup lang="ts">
// Palette loading between first phrase and first results: small book riffling pages, quiet line, lamp hairline sweeping above query.
// Shows after typing pause + `quick` more (Results sets `--loading-wait`, so fast answers show no loading), fades in over `standard`; loops on `caret` with pages staggered `instant`.
// Reduce Motion: book still, hairline not drawn; polite live region reads line once, state aria-busy, pictures hidden from AT.
const { t } = useI18n()
</script>

<template>
  <div
    class="loading relative flex flex-col items-center gap-ms px-lg pt-lg pb-xl"
    aria-busy="true"
    data-testid="search.loading"
  >
    <span
      class="book"
      aria-hidden="true"
    >
      <span
        v-for="page in 5"
        :key="page"
        class="page"
        :style="{ '--n': page - 1 }"
      />
    </span>
    <p
      class="text-caption text-ink-faint"
      aria-hidden="true"
    >
      {{ t('search.loadingShelves') }}
    </p>
    <span
      class="sweep"
      aria-hidden="true"
    />
    <span class="sr-only">{{ t('search.loadingShelves') }}</span>
  </div>
</template>

<style scoped>
/* Nothing for the typing pause and a `quick` (--loading-wait), then the state fades in. */
.loading {
  animation: loading-in var(--duration-standard) var(--ease-standard) var(--loading-wait, var(--duration-quick)) both;
}
@keyframes loading-in {
  from {
    opacity: 0;
  }
}

/* Five pages hinged at the spine flip over and back. */
.book {
  position: relative;
  display: block;
  width: var(--spacing-lg);
  height: var(--spacing-lg);
  perspective: calc(var(--spacing-xxl) * 2);
}
.page {
  position: absolute;
  inset: 0;
  border: var(--stroke-rule) solid var(--color-ink-faint);
  border-radius: var(--radius-cover-sm);
  background: var(--color-surface-raised);
  transform-origin: left center;
  /* At rest the pages are fanned a little, the still picture of a book mid-flip. */
  transform: rotateY(calc(var(--n) * -14deg));
  animation: flip calc(var(--duration-caret) * 1.4) var(--ease-standard) calc(var(--n) * var(--duration-instant) * 1.2) infinite alternate;
}
@keyframes flip {
  0%,
  15% {
    transform: rotateY(0deg);
  }
  85%,
  100% {
    transform: rotateY(-150deg);
  }
}

/* The hairline sits on the palette's divider, just above the query; a lamp-coloured stretch of it travels left to right. */
.sweep {
  position: absolute;
  inset: auto 0 0;
  height: var(--stroke-rule);
  overflow: hidden;
}
.sweep::after {
  content: '';
  position: absolute;
  inset: 0;
  width: 40%;
  background: linear-gradient(90deg, transparent, var(--color-accent), transparent);
  animation: sweep calc(var(--duration-caret) * 1.6) var(--ease-standard) infinite;
}
@keyframes sweep {
  from {
    translate: -100% 0;
  }
  to {
    translate: 250% 0;
  }
}

/* Reduce Motion: a still picture, with no movement at all. */
@media (prefers-reduced-motion: reduce) {
  .page,
  .sweep::after {
    animation: none;
  }
  .sweep {
    display: none;
  }
}
</style>
