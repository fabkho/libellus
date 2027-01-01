<script setup lang="ts">
// The top of another member's profile (social v1, U4): her large avatar (FriendsAvatar, 512 px photo or initials
// from stores/memberPhotos.ts), name, since when she reads here, Library line, and counts shown. Beside the Profile's
// own Hero, which stays hers (ring button, own placeholders). Slot: what goes under the name (private lock and text).
import type { ProfileLink } from '~/data/profileLinks'
import type { MemberCard } from '~/data/social'
import type { FollowsList, MemberFollowCounts } from '~/data/socialShapes'

// `links`: her profile links (WP-22), only what she shows to this member; none, no chips.
// `follows` / `followsOn`: her accepted connection counts row, when her profile is visible and her Follows switch is on.
const props = withDefaults(
  defineProps<{
    card: MemberCard
    since?: string | null
    library?: string | null
    links?: readonly ProfileLink[]
    follows?: MemberFollowCounts | null
    followsOn?: boolean
  }>(),
  { follows: null, followsOn: false },
)
const emit = defineEmits<{ openFollows: [list: FollowsList] }>()

const { t } = useI18n()
const { monthYear } = useFigures()
const name = computed(() => props.card.name?.trim() || t('member.someone'))

// Her name is where the page begins: focus goes there when a button that stood under it is gone.
const title = useTemplateRef<HTMLElement>('title')
defineExpose({ focus: () => title.value?.focus({ preventScroll: true }) })
</script>

<template>
  <section
    class="relative flex flex-col items-center px-xl pt-sm text-center"
    data-testid="member.hero"
  >
    <!-- The avatar's ring at the hero's size: its own size token raised for this one, its initials with it. -->
    <span
      class="ring rounded-pill"
      data-testid="member.avatar"
    >
      <FriendsAvatar
        :card="card"
        size="large"
      />
    </span>
    <h1
      ref="title"
      tabindex="-1"
      class="mt-md max-w-full truncate text-title"
      data-testid="member.name"
    >
      {{ name }}
    </h1>
    <p
      v-if="since"
      class="mt-xs text-body text-ink-muted"
      data-testid="member.since"
    >
      {{ t('member.since', { month: monthYear(since) }) }}
    </p>
    <p
      v-if="library"
      class="eyebrow mt-sm"
      data-testid="member.library"
    >
      {{ library }}
    </p>
    <FriendsMemberFollowsCounts
      v-if="followsOn"
      :counts="follows"
      :visible="true"
      :follows="true"
      @open="emit('openFollows', $event)"
    />
    <ProfileSocialMenu
      v-if="links?.length"
      :links="links"
      testid="member.socials"
      class="mt-xs"
    />
    <slot />
  </section>
</template>

<style scoped>
.ring {
  --size-avatar: var(--size-cover-md);
  display: block;
  width: var(--size-cover-md);
  height: var(--size-cover-md);
}
.ring :deep(> span) {
  font-size: var(--text-title);
  line-height: var(--text-title--line-height);
}
</style>
