<script setup lang="ts">
// Settings → Notifications: one row into the pushed Notifications screen (docs/plans/push-notifications.md §6.1).
// Visible only under the rollout flag (NUXT_PUBLIC_NOTIFICATIONS); the import page's own push button is separate.
import { notificationsAllowed } from '~/utils/notificationsFlag'

const { t } = useI18n()
const session = useSessionStore()
const config = useRuntimeConfig().public as { notifications?: unknown; shelfOwnerId?: unknown }
const allowed = computed(() => notificationsAllowed(config.notifications, session.member?.id, config.shelfOwnerId))
</script>

<template>
  <section
    v-if="allowed"
    id="notifications"
    class="flex flex-col gap-sm"
    data-testid="settings.notifications"
  >
    <h2
      class="eyebrow"
      data-testid="settings.notificationsHeading"
    >
      {{ t('settings.notificationsHeading') }}
    </h2>
    <UiRowGroup>
      <UiRow
        to="/profile/notifications"
        icon="bell"
        :label="t('notifications.title')"
        chevron
        data-testid="profile.notifications"
      />
    </UiRowGroup>
  </section>
</template>
