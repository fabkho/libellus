<script setup lang="ts">
// "Contains spoilers" (social v2a, contract §1.1/§3): footer of review box in finish/edit-read sheets (UiTextArea `footer`, opens once there is text).
// On, review is folded for followers who have not finished the Book; `v-model` is the sheet flag (off by default; stores reset it when review is emptied); `disabled` while saving.
// Whole line is the switch (`role=switch`, 44 px high); `testid` (`finish.spoilers`, `editSession.spoilers`).
const spoilers = defineModel<boolean>({ required: true })
withDefaults(defineProps<{ disabled?: boolean; testid?: string }>(), { disabled: false, testid: 'review.spoilers' })

const { t } = useI18n()
const hint = useId()
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="spoilers"
    :aria-describedby="hint"
    :disabled="disabled"
    class="flex min-h-(--size-touch) w-full items-center justify-between gap-md text-footnote text-ink-muted disabled:opacity-50"
    :data-testid="testid"
    @click.prevent="spoilers = !spoilers"
  >
    {{ t('review.spoilers') }}
    <UiSwitch :on="spoilers" />
  </button>
  <p
    :id="hint"
    class="-mt-xs pb-xs text-caption text-ink-faint"
  >
    {{ t('review.spoilersHint') }}
  </p>
</template>
