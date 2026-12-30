<script setup lang="ts">
// A review its author flagged as spoilers, for a reader who has not finished the Book (social v2a, contract §1.1 and §3): shows "Contains spoilers · Show anyway"; *Show anyway* reveals that one review (no state kept, a new view folds it again) and focuses its line (the slot's first `tabindex="-1"`), as the pressed button is gone. Stars and the rest stay. Props: `folded`, `name` (author), `testid` (placeholder, default `review.folded`); button `review.showAnyway`; wrapper `display: contents`.
const props = withDefaults(defineProps<{ folded?: boolean; name?: string; testid?: string }>(), { folded: false, name: '', testid: 'review.folded' })

const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')
const shown = ref(false)
// A read that is another row's now (a list that moved) folds again.
watch(
  () => props.folded,
  () => (shown.value = false),
)

async function show() {
  shown.value = true
  await nextTick()
  root.value?.querySelector<HTMLElement>('[tabindex="-1"]')?.focus()
}
</script>

<template>
  <div
    ref="root"
    class="contents"
  >
    <slot v-if="!folded || shown" />
    <p
      v-else
      class="mt-xs text-subhead text-ink-muted"
      :data-testid="testid"
    >
      {{ t('review.folded') }}<span aria-hidden="true"> · </span>
      <button
        type="button"
        class="show text-accent-ink font-medium"
        :aria-label="t('review.showAnywayLabel', { name: name || t('member.someone') })"
        data-testid="review.showAnyway"
        @click="show"
      >
        {{ t('review.showAnyway') }}
      </button>
    </p>
  </div>
</template>

<style scoped>
/* A 44 px target around a small word, as every text button. */
.show {
  position: relative;
}
.show::after {
  position: absolute;
  inset: 50% calc(-1 * var(--spacing-xs)) auto;
  height: var(--size-touch);
  content: '';
  transform: translateY(-50%);
}
</style>
