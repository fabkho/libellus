<script setup lang="ts">
// "Show it anyway?" (docs/plans/buddy-read-shared.md §5.4) before opening a Section her marker has not
// reached: nothing of the Section loads until yes, her own marker does not move, and the answer is kept on
// the device as a peek (stores/buddyRead.ts). A veiled Section's title is never spoken here.
const props = withDefaults(defineProps<{ number: number | string; end?: boolean; prefix?: string }>(), { end: false, prefix: 'together.showAnyway' })
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ show: [] }>()

const { t } = useI18n()
// Kept while the dialog slides away, so its title does not change under her.
const shown = ref(props.number)
const isEnd = ref(Boolean(props.end))
watch(open, (now) => {
  if (!now) return
  shown.value = props.number
  isEnd.value = Boolean(props.end)
})

function confirm() {
  open.value = false
  emit('show')
}
</script>

<template>
  <UiConfirm
    v-model:open="open"
    tone="primary"
    :title="isEnd ? t(`${prefix}.titleEnd`) : t(`${prefix}.title`, { n: shown })"
    :text="t(`${prefix}.text`)"
    :action="t(`${prefix}.action`)"
    :cancel-label="t(`${prefix}.cancel`)"
    :testid="prefix"
    @confirm="confirm"
  />
</template>
