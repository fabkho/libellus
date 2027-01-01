<script setup lang="ts">
// Heart on a finished read (social v2a §3, layout B): the shared UiPulseHeart pill (size 24, the row's compact variant)
// in the row's right column under Want to read, count beside the glyph (hidden at 0), pop/roll/beat on a like; props
// only, row wires `toggle`; offline/busy stay `aria-disabled` and keep focus; name social.like.label + count, aria-pressed.
const props = withDefaults(
  defineProps<{ count: number; liked?: boolean; offline?: boolean; busy?: boolean; name: string; title: string; testid?: string; size?: number }>(),
  { liked: false, offline: false, busy: false, testid: 'feed.like', size: 24 },
)
const emit = defineEmits<{ toggle: [] }>()

const { t } = useI18n()
const blocked = computed(() => props.offline || props.busy)
// The pill is the idle ink when offline, even on a liked read (the old heart's faint offline state).
const likedColor = computed(() => (props.offline ? 'var(--color-ink-faint)' : 'var(--color-accent)'))

/** Offline and busy keep focus (`aria-disabled`, not native `disabled`); their clicks never reach PulseHeart. */
function guard(event: Event) {
  if (!blocked.value) return
  event.preventDefault()
  event.stopPropagation()
}
function changed() {
  if (!blocked.value) emit('toggle')
}
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center"
    @click.capture="guard"
  >
    <UiPulseHeart
      :liked="liked"
      :count="count"
      :show-count="count > 0"
      :size="size"
      :label="t('social.like.label', { name, title })"
      :liked-color="likedColor"
      class-name="shrink-0"
      :aria-disabled="blocked"
      :data-testid="testid"
      @change="changed"
    />
    <!-- Hidden twin for the flows' `<testid>.count` (PulseHeart's own count has no test id); not in the a11y tree. -->
    <span
      hidden
      :data-testid="`${testid}.count`"
    >{{ count }}</span>
  </span>
</template>
