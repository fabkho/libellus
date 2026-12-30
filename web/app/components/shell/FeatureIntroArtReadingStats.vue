<script setup lang="ts">
// The drawing for `art: reading-stats`: Home's greeting with the private stats line under it — pages logged, the
// reading streak and a finished book. Reusable by any feature introduction that points at the hero stats.
</script>

<template>
  <svg
    viewBox="0 0 76 72"
    class="size-full"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect
      x="8"
      y="8"
      width="60"
      height="56"
      rx="8"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <circle
      cx="19"
      cy="21"
      r="4"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <path
      d="M27 19h18m-18 6h11"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <rect
      x="13"
      y="31"
      width="50"
      height="16"
      rx="8"
      class="fill-accent-soft stroke-accent"
      stroke-width="1.75"
    />
    <path
      d="M23 35h5l3 3v4h-8z"
      class="stroke-accent"
      stroke-width="1.5"
    />
    <path
      d="M34 37c1-1.5 2.5-1.5 3.5 0 .8 1.2.5 2.8-.8 4.2-1.3-1.4-1.6-3-2.7-4.2z"
      class="stroke-accent"
      stroke-width="1.5"
    />
    <circle
      cx="47"
      cy="39"
      r="4.5"
      class="stroke-accent"
      stroke-width="1.5"
    />
    <path
      d="m45 39 1.5 1.5L49.5 37"
      class="stroke-accent"
      stroke-width="1.5"
    />
    <path
      d="M17 54h15m6 0h10m6 0h5"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
  </svg>
</template>
