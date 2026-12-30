<script setup lang="ts">
// Top of a tab, as iOS's Large Title bar: `bar-top` clear of the browser toolbar, a 44 pt controls row
// (sync chip leading, avatar trailing — photo, or lamp dot for a waiting follow request/buddy invite, no
// count), then the title block (`<screen>.title`). Settings read at shell start and foreground, online only.
import { useAvatarStore } from '~/stores/avatar'
import { useBuddyInvitesStore } from '~/stores/buddyInvites'
import { useSessionStore } from '~/stores/session'
import { useSocialStore } from '~/stores/social'

withDefaults(defineProps<{ screen: string; title: string; size?: 'title' | 'large'; eyebrow?: string }>(), {
  size: 'large',
  eyebrow: undefined,
})

const { t } = useI18n()
const session = useSessionStore()
const initials = computed(() => initialsOf(session.member?.email ?? '', session.member?.name))
const avatar = useAvatarStore()
onMounted(() => void avatar.load())

const social = useSocialStore()
const online = useOnline()
// A buddy read invitation lights the same lamp (stores/buddyInvites.ts).
const invites = useBuddyInvitesStore()
const requestWaits = computed(() => social.requests > 0)
const inviteWaits = computed(() => invites.count > 0)
const avatarLabel = computed(() =>
  requestWaits.value && inviteWaits.value
    ? t('shell.avatarBoth', { initials: initials.value })
    : requestWaits.value
      ? t('shell.avatarRequest', { initials: initials.value })
      : inviteWaits.value
        ? t('shell.avatarInvite', { initials: initials.value })
        : t('shell.avatarLabel', { initials: initials.value }),
)
function refreshRequests() {
  if (document.visibilityState !== 'visible' || !online.value) return
  void social.load(true)
  void invites.load()
}
onMounted(() => {
  if (online.value) {
    void social.load()
    void invites.load()
  }
  document.addEventListener('visibilitychange', refreshRequests)
})
onUnmounted(() => document.removeEventListener('visibilitychange', refreshRequests))
</script>

<template>
  <header
    class="bar-top relative z-20 px-screen"
    data-testid="shell.header"
    data-page-reveal-header
  >
    <div class="flex h-(--size-touch) items-center justify-between gap-sm">
      <ShellSyncChip />
      <!-- A tab's own button (the Friends tab's People) sits beside the avatar, at the trailing edge. -->
      <div class="flex shrink-0 items-center">
        <slot name="actions" />
        <!-- Her initials are what is drawn on the avatar, so they are what its name starts with: a voice user says
             what she sees (WCAG 2.5.3, label in name). -->
        <NuxtLink
          to="/profile"
          :aria-label="avatarLabel"
          class="-mr-sm flex shrink-0 size-(--size-touch) items-center justify-center"
          data-testid="shell.avatar"
          data-page-reveal-item
        >
          <span class="relative flex">
            <UiAvatar
              :initials="initials"
              :photo="avatar.small"
              data-profile-avatar
            />
            <Transition name="dot">
              <span
                v-if="requestWaits || inviteWaits"
                class="request-dot pointer-events-none absolute rounded-pill bg-accent"
                aria-hidden="true"
                data-testid="shell.avatarDot"
              />
            </Transition>
          </span>
        </NuxtLink>
      </div>
    </div>
    <div class="flex min-w-0 flex-col gap-sm py-bar">
      <p
        v-if="eyebrow"
        class="eyebrow"
        :data-testid="`${screen}.date`"
        data-page-reveal-item
      >
        {{ eyebrow }}
      </p>
      <h1
        class="truncate"
        :class="size === 'title' ? 'text-title' : 'text-large-title'"
        :data-testid="`${screen}.title`"
        data-page-reveal-item
      >
        {{ title }}
      </h1>
      <slot name="below-title" />
    </div>
  </header>
</template>

<style scoped>
/* A lamp dot on the avatar's upper right edge, ringed in the room colour so it reads on a photo too. */
.request-dot {
  top: 0;
  right: 0;
  width: var(--spacing-sm);
  height: var(--spacing-sm);
  border: var(--stroke-rule) solid var(--color-surface);
}
.dot-enter-active,
.dot-leave-active {
  transition: opacity var(--duration-quick) var(--ease-standard);
}
.dot-enter-from,
.dot-leave-to {
  opacity: 0;
}
</style>
