<script setup lang="ts">
// The drawing for `art: friends-week`: a seven-day calendar strip with a mini cover and reading dots
// on the days a friend read.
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
      y="12"
      width="60"
      height="48"
      rx="9"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <path
      d="M8 23h60"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <path
      d="M18 17h6m14 0h6m14 0h6"
      class="stroke-accent"
      stroke-width="1.75"
    />
    <rect
      x="14"
      y="31"
      width="8"
      height="19"
      rx="2.5"
      class="fill-accent-soft stroke-accent"
      stroke-width="1.5"
    />
    <path
      d="M23 49h6m-6-7h4"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <circle
      cx="34"
      cy="38"
      r="2.25"
      class="fill-accent"
    />
    <circle
      cx="43"
      cy="38"
      r="2.25"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <rect
      x="48"
      y="31"
      width="8"
      height="15"
      rx="2.5"
      class="stroke-accent"
      stroke-width="1.5"
    />
    <circle
      cx="61"
      cy="38"
      r="2.25"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <path
      d="M32 53h20"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
  </svg>
</template>
