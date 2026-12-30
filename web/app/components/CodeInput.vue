<script setup lang="ts">
// Six boxes break iOS autofill and paste: the keyboard's one-time-code suggestion fills
// this one real, transparent (not hidden) input, and the cells below only draw it
// (docs/parity.md, Verify). A hidden input gets no code suggestion.
defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{ id: string; length?: number; invalid?: boolean }>(), {
  length: 6,
})

const value = defineModel<string>({ required: true })

const input = useTemplateRef<HTMLInputElement>('input')
const focused = ref(false)

const digits = computed(() => value.value.slice(0, props.length))

// Only the cell the next digit lands in is marked, and only while the field
// actually has the keyboard.
const active = (index: number) => focused.value && index === digits.value.length

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div class="relative">
    <div
      class="flex gap-sm"
      aria-hidden="true"
    >
      <span
        v-for="cell in length"
        :key="cell"
        class="relative flex h-(--size-query) flex-1 items-center justify-center rounded-md border bg-fill figures text-title text-ink transition-colors duration-(--duration-quick) ease-standard"
        :class="invalid ? 'border-error' : active(cell - 1) ? 'border-accent bg-accent-soft' : 'border-hairline'"
      >
        {{ digits[cell - 1] }}
        <span
          v-if="active(cell - 1)"
          class="caret absolute h-lg w-(--stroke-focus) rounded-pill bg-accent"
        />
      </span>
    </div>

    <input
      :id="id"
      ref="input"
      v-model="value"
      type="text"
      inputmode="numeric"
      autocomplete="one-time-code"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="go"
      :maxlength="length"
      :aria-invalid="invalid ? true : undefined"
      v-bind="$attrs"
      class="absolute inset-0 h-full w-full bg-transparent text-center text-title text-transparent caret-transparent outline-none"
      @focus="focused = true"
      @blur="focused = false"
    >
  </div>
</template>

<style scoped>
/* The lamp caret in the cell the next digit lands in, blinking like a caret. */
.caret {
  animation: blink var(--duration-caret) steps(1) infinite;
}

@keyframes blink {
  50% {
    opacity: 0;
  }
}
</style>
