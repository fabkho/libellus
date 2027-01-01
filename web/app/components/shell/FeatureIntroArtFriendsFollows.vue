<script setup lang="ts">
// The drawing for `art: friends-follows`: a follow graph of member avatars — her circle with two
// connected readers beside it — over a quiet follows-count pill.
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
    <circle
      cx="38"
      cy="23"
      r="9"
      class="fill-accent-soft stroke-accent"
      stroke-width="1.75"
    />
    <circle
      cx="38"
      cy="21"
      r="3"
      class="stroke-accent"
      stroke-width="1.5"
    />
    <path
      d="M32.5 29c1.2-2 3.1-3 5.5-3s4.3 1 5.5 3"
      class="stroke-accent"
      stroke-width="1.5"
    />
    <path
      d="M29 23l-10 4m28-4 10 4"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <circle
      cx="15"
      cy="31"
      r="6"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <circle
      cx="61"
      cy="31"
      r="6"
      class="fill-accent-soft stroke-ink-muted"
      stroke-width="1.5"
    />
    <circle
      cx="15"
      cy="30"
      r="2"
      class="stroke-ink-muted"
      stroke-width="1.25"
    />
    <circle
      cx="61"
      cy="30"
      r="2"
      class="stroke-ink-muted"
      stroke-width="1.25"
    />
    <rect
      x="18"
      y="44"
      width="40"
      height="16"
      rx="8"
      class="fill-accent-soft stroke-accent"
      stroke-width="1.75"
    />
    <circle
      cx="27"
      cy="52"
      r="2"
      class="fill-accent"
    />
    <circle
      cx="34"
      cy="52"
      r="2"
      class="stroke-ink-muted"
      stroke-width="1.5"
    />
    <path
      d="M43 52h8"
      class="stroke-accent"
      stroke-width="1.75"
    />
  </svg>
</template>
