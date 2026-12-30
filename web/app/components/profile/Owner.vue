<script setup lang="ts">
// Only the owner sees this group: Errors, Waitlist and Feedback. Appearance and reading cards
// are every member's preferences now, in Customization.vue.
import { useFeedbackStore } from '~/stores/feedback'
import { useOwnerErrorsStore } from '~/stores/ownerErrors'
import { useWaitlistStore } from '~/stores/waitlist'

const { t } = useI18n()
const errors = useOwnerErrorsStore()
const waitlist = useWaitlistStore()
const feedback = useFeedbackStore()
onMounted(() => {
  void errors.load()
  void waitlist.load()
  void feedback.load()
})
</script>

<template>
  <section
    v-if="errors.isOwner"
    id="owner"
    class="flex flex-col gap-sm"
    data-testid="settings.owner"
  >
    <h2
      class="eyebrow"
      data-testid="settings.ownerHeading"
    >
      {{ t('settings.owner') }}
    </h2>
    <UiRowGroup>
      <UiRow
        to="/profile/errors"
        icon="flag"
        :label="t('ownerErrors.row')"
        chevron
        data-testid="profile.errors"
      >
        <span
          v-if="errors.fresh"
          class="figures rounded-pill bg-accent-soft px-sm text-meta text-accent-ink"
          :aria-label="t('ownerErrors.rowNew', { count: errors.fresh })"
          data-testid="profile.errorsNew"
        >{{ errors.fresh }}</span>
        <span
          v-else-if="errors.groups?.length"
          class="figures text-ink-muted"
          data-testid="profile.errorsValue"
        >{{ errors.groups.length }}</span>
        <span
          v-else-if="errors.groups"
          class="text-ink-faint"
          data-testid="profile.errorsValue"
        >{{ t('ownerErrors.rowNone') }}</span>
      </UiRow>
      <UiRow
        to="/profile/waitlist"
        icon="mail"
        :label="t('waitlist.row')"
        chevron
        data-testid="profile.waitlist"
      >
        <span
          v-if="waitlist.waitingCount"
          class="figures text-ink-muted"
          data-testid="profile.waitlistValue"
        >{{ t('waitlist.rowValue', { count: waitlist.waitingCount }) }}</span>
        <span
          v-else-if="waitlist.waitingCount !== null"
          class="text-ink-faint"
          data-testid="profile.waitlistValue"
        >{{ t('waitlist.rowNone') }}</span>
      </UiRow>
      <UiRow
        to="/profile/feedback"
        icon="mail"
        :label="t('feedback.row')"
        chevron
        data-testid="profile.feedback"
      >
        <span
          v-if="feedback.openCount"
          class="figures text-ink-muted"
          data-testid="profile.feedbackValue"
        >{{ t('feedback.rowValue', { count: feedback.openCount }) }}</span>
        <span
          v-else-if="feedback.openCount !== null"
          class="text-ink-faint"
          data-testid="profile.feedbackValue"
        >{{ t('feedback.rowNone') }}</span>
      </UiRow>
    </UiRowGroup>
  </section>
</template>
