<script setup lang="ts">
// Heart on a finished read (social v2a §3, owner's layout B): icon in row's right column under Want to read, count under it (hidden at 0), lamp-coloured when liked; props only, row wires `toggle` (FriendsLikes, stores/likes.ts).
// One constant name ("Like Ida’s read of Piranesi") plus `aria-pressed`; count part of same `sr-only` name (aria-label would hide it). Offline/busy `aria-disabled` (offline stays faint, no word); own reads have no heart.
// Count hangs under icon without taking column room (main.css `icon-action`). `name`/`title` are read owner/Book; test ids `<testid>`, `<testid>.count`.
const props = withDefaults(
  defineProps<{ count: number; liked?: boolean; offline?: boolean; busy?: boolean; name: string; title: string; testid?: string }>(),
  { liked: false, offline: false, busy: false, testid: 'feed.like' },
)
const emit = defineEmits<{ toggle: [] }>()

const { t } = useI18n()
function press() {
  if (!props.offline && !props.busy) emit('toggle')
}
</script>

<template>
  <button
    type="button"
    class="icon-action"
    :class="offline ? 'text-ink-faint' : liked ? 'text-accent-ink' : 'text-ink-faint'"
    :aria-disabled="offline || busy"
    :aria-pressed="liked"
    :data-testid="testid"
    @click="press"
  >
    <UiIcon
      name="heart"
      :size="18"
      :class="liked && 'fill-current'"
    />
    <span
      v-if="count > 0"
      class="figures absolute top-full -mt-xxs text-meta"
      aria-hidden="true"
      :data-testid="`${testid}.count`"
    >{{ count }}</span>
    <!-- The button's name, from its content (an aria-label would hide the count): the label, then the count when there is one. -->
    <span class="sr-only">{{ t('social.like.label', { name, title }) }}<template v-if="count > 0">, {{ t('social.like.count', { count }, count) }}</template></span>
  </button>
</template>
