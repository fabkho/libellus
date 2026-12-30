<script setup lang="ts">
// One member in People's Following/Followers (social v1, U3): avatar and name (opens `/friends/<id>`), trailing Follow back (`followBack` 'offer', or Requested) and ⋯ (member sheet).
// No counts/chevron; avatar is FriendsAvatar (photo over initials). Props `member`, `followBack`, `offline` (Follow back says so and waits), `busy`; emits `more`, `followBack`.
// Test ids: `people.row`, `people.rowMore`, `people.followBack`, `people.requested`.
import type { MemberCard } from '~/data/socialShapes'
import type { FollowBackFace } from '~/utils/people'

const props = withDefaults(defineProps<{ member: MemberCard; followBack?: FollowBackFace; offline?: boolean; busy?: boolean }>(), {
  followBack: null,
  offline: false,
  busy: false,
})
defineEmits<{ more: []; followBack: [] }>()

const { t } = useI18n()
const name = computed(() => props.member.name?.trim() || t('member.someone'))
</script>

<template>
  <div
    class="flex min-h-(--size-row) items-center gap-ms py-xs"
    data-testid="people.row"
  >
    <NuxtLink
      :to="`/friends/${member.id}`"
      class="flex min-h-(--size-touch) min-w-0 flex-1 items-center gap-ms active:opacity-70"
      data-testid="people.rowMember"
    >
      <FriendsAvatar :card="member" />
      <span class="min-w-0 flex-1 truncate text-body">{{ name }}</span>
    </NuxtLink>
    <UiButton
      v-if="followBack === 'offer'"
      tone="secondary"
      size="sm"
      :disabled="busy"
      :offline="offline"
      data-testid="people.followBack"
      @click="$emit('followBack')"
    >
      {{ t('people.followBack') }}
    </UiButton>
    <span
      v-else-if="followBack === 'requested'"
      class="shrink-0 px-sm text-caption text-ink-muted"
      data-testid="people.requested"
    >{{ t('member.requested') }}</span>
    <button
      type="button"
      :aria-label="t('people.moreLabel', { name })"
      class="-mr-sm flex size-(--size-touch) shrink-0 items-center justify-center text-ink-faint active:text-ink"
      data-testid="people.rowMore"
      @click="$emit('more')"
    >
      <UiIcon
        name="more"
        :size="20"
      />
    </button>
  </div>
</template>
