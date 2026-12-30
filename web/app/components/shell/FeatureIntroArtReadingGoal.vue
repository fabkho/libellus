<script setup lang="ts">
// The drawing for `art: reading-goal`: a calendar with a day's pages-per-day target ring. Reusable by any feature
// introduction that points at a daily goal in Settings.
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
      x="10"
      y="12"
      width="56"
      height="50"
      rx="8"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <path
      d="M25 8v8m26-8v8M10 24h56"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <path
      d="M19 34h12m-12 7h9m-9 7h7"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <circle
      cx="48"
      cy="43"
      r="11"
      class="stroke-accent"
      stroke-width="1.75"
    />
    <path
      d="M48 36v7l4.5 3"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <circle
      cx="59"
      cy="31"
      r="2.5"
      class="fill-accent"
    />
  </svg>
</template>
