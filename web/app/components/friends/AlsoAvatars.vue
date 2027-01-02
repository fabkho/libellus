<script setup lang="ts">
// Who in her friends reads/wants this Book (social v2a, contract §3/§1.4): up to 3 overlapping avatars
// on a cover edge, "+N" (props members/more/kind) and a names sheet; test ids `<testid>` (default
// alsoAvatars), `.sheet`, `.row`, `.member`, `.more`. `--friends-ring` separates them; keep 44 px clear.
import type { MemberCard } from '~/data/socialShapes'

const props = withDefaults(defineProps<{ members: readonly MemberCard[]; more?: number; kind: 'reading' | 'want'; testid?: string }>(), {
  more: 0,
  testid: 'alsoAvatars',
})

const SHOWN = 3
const { t } = useI18n()
const open = ref(false)
const shown = computed(() => props.members.slice(0, SHOWN))
const extra = computed(() => Math.max(0, props.more) + Math.max(0, props.members.length - SHOWN))
const nameOf = (member: MemberCard) => member.name?.trim() || t('member.someone')
const names = computed(() => {
  const parts = friendsNameParts(props.members.slice(0, SHOWN).map(nameOf), extra.value)
  return t(`social.friends.names.${parts.key}`, parts.args, parts.count)
})
const label = computed(() => t(`social.friends.${props.kind}`, { names: names.value }))
const title = computed(() => t(props.kind === 'reading' ? 'social.friends.sheetReading' : 'social.friends.sheetWant'))
</script>

<template>
  <span
    v-if="members.length"
    class="friends"
  >
    <button
      type="button"
      class="hit flex items-center rounded-pill"
      :aria-label="label"
      aria-haspopup="dialog"
      :data-testid="testid"
      @click="open = true"
    >
      <span
        v-for="(member, i) in shown"
        :key="member.id"
        class="mini"
        :class="i > 0 && 'overlap'"
        aria-hidden="true"
      >
        <FriendsAvatar
          :card="member"
          single
        />
      </span>
      <span
        v-if="extra > 0"
        class="disc overlap"
        aria-hidden="true"
      >
        <span class="chip figures text-meta font-medium text-ink-muted edge rounded-pill bg-fill">+{{ extra }}</span>
      </span>
    </button>

    <UiSheet
      v-model:open="open"
      header-mode="fixed"
      header-layout="title"
      :title="title"
      testid="alsoAvatars.sheet"
    >
      <div class="flex flex-col gap-md pt-xs pb-lg">
        <UiRowGroup>
          <ul>
            <li
              v-for="member in members"
              :key="member.id"
              class="border-hairline not-first:border-t"
              data-testid="alsoAvatars.row"
            >
              <NuxtLink
                :to="`/friends/${member.id}`"
                class="flex min-h-(--size-row) items-center gap-ms px-inset py-xs active:opacity-70"
                data-testid="alsoAvatars.member"
              >
                <FriendsAvatar :card="member" />
                <span class="min-w-0 flex-1 truncate text-body">{{ nameOf(member) }}</span>
              </NuxtLink>
            </li>
          </ul>
        </UiRowGroup>
        <p
          v-if="extra > 0"
          class="text-center text-subhead text-ink-muted"
          data-testid="alsoAvatars.more"
        >{{ t('social.friends.more', { count: extra }) }}</p>
      </div>
    </UiSheet>
  </span>
</template>

<style scoped>
/* Small avatars: UiAvatar reads its size from --size-avatar, so the small ones are that token turned down here
   (--size-avatar-xs). One initial (the avatar's own text-meta size, centred), or her photo over it. */
.mini,
.disc {
  display: flex;
  border-radius: var(--radius-pill);
  /* An opaque disc under the avatar (its fill is see-through), so the cover does not show through; the same colour is the ring. */
  background: var(--friends-ring, var(--color-surface));
  box-shadow: 0 0 0 var(--spacing-xxs) var(--friends-ring, var(--color-surface));
}
.mini {
  --size-avatar: var(--size-avatar-xs);
}
.overlap {
  margin-inline-start: calc(-1 * var(--spacing-xs));
}
/* "+N": a chip as tall as the avatars, wider when it needs to be. */
.chip {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: var(--size-avatar-xs);
  height: var(--size-avatar-xs);
  padding-inline: var(--spacing-xs);
  position: relative;
}
/* The tap target is the app's 44 px, around a stack that draws small: as tall as --size-touch, a little wider than the stack. */
.hit {
  position: relative;
}
.hit::before {
  position: absolute;
  inset-block: calc((var(--size-touch) - var(--size-avatar-xs)) / -2);
  inset-inline: calc(-1 * var(--spacing-sm));
  content: '';
}
</style>
