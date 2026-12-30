<script setup lang="ts">
// A quiet CSS ring while something is on its way. Decorative only: the surrounding status
// message carries the words (`role="status"`), and reduced-motion stops the rotation.
withDefaults(defineProps<{ size?: number }>(), { size: 18 })
</script>

<template>
  <span
    class="spinner"
    :style="{ width: `${size}px`, height: `${size}px` }"
    aria-hidden="true"
  />
</template>

<style scoped>
.spinner {
  display: inline-block;
  flex: none;
  box-sizing: border-box;
  border-radius: 999px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  opacity: 0.85;
  animation: ui-spinner 0.8s linear infinite;
}
@keyframes ui-spinner {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
    border-right-color: currentColor;
    opacity: 0.5;
  }
}
</style>
