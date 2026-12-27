<script setup lang="ts">
// Only the owner sees this group. Glass and reading cards are preferences for this device.
import { useFeedbackStore } from '~/stores/feedback'
import { useGlassStore } from '~/stores/glass'
import { useOwnerErrorsStore } from '~/stores/ownerErrors'
import { READING_LAYOUTS, useReadingLayoutStore } from '~/stores/readingLayout'
import { useWaitlistStore } from '~/stores/waitlist'
import { GLASS_LEVELS, type GlassLevel } from '~/utils/glass'

const { t } = useI18n()
const errors = useOwnerErrorsStore()
const waitlist = useWaitlistStore()
const feedback = useFeedbackStore()
const glass = useGlassStore()
onMounted(() => {
  void errors.load()
  void waitlist.load()
  void feedback.load()
})

const glassLevel = computed({ get: () => glass.level, set: (level: GlassLevel) => glass.set(level) })
const glassOptions = computed(() => GLASS_LEVELS.map((value) => ({ value, label: t(`profile.account.glassLevel.${value}`) })))
const cards = useReadingLayoutStore()
const layoutOptions = computed(() => READING_LAYOUTS.map((value) => ({ value, label: t(`profile.account.layout.${value}`) })))
</script>

<template>
  <section v-if="errors.isOwner" id="owner" class="flex flex-col gap-sm" data-testid="settings.owner">
    <h2 class="eyebrow" data-testid="settings.ownerHeading">{{ t('settings.owner') }}</h2>
    <UiRowGroup>
      <UiRow to="/profile/errors" icon="flag" :label="t('ownerErrors.row')" chevron data-testid="profile.errors">
        <span
          v-if="errors.fresh"
          class="figures rounded-pill bg-accent-soft px-sm text-meta text-accent-ink"
          :aria-label="t('ownerErrors.rowNew', { count: errors.fresh })"
          data-testid="profile.errorsNew"
        >{{ errors.fresh }}</span>
        <span v-else-if="errors.groups?.length" class="figures text-ink-muted" data-testid="profile.errorsValue">{{ errors.groups.length }}</span>
        <span v-else-if="errors.groups" class="text-ink-faint" data-testid="profile.errorsValue">{{ t('ownerErrors.rowNone') }}</span>
      </UiRow>
      <UiRow to="/profile/waitlist" icon="mail" :label="t('waitlist.row')" chevron data-testid="profile.waitlist">
        <span v-if="waitlist.waitingCount" class="figures text-ink-muted" data-testid="profile.waitlistValue">{{ t('waitlist.rowValue', { count: waitlist.waitingCount }) }}</span>
        <span v-else-if="waitlist.waitingCount !== null" class="text-ink-faint" data-testid="profile.waitlistValue">{{ t('waitlist.rowNone') }}</span>
      </UiRow>
      <UiRow to="/profile/feedback" icon="mail" :label="t('feedback.row')" chevron data-testid="profile.feedback">
        <span v-if="feedback.openCount" class="figures text-ink-muted" data-testid="profile.feedbackValue">{{ t('feedback.rowValue', { count: feedback.openCount }) }}</span>
        <span v-else-if="feedback.openCount !== null" class="text-ink-faint" data-testid="profile.feedbackValue">{{ t('feedback.rowNone') }}</span>
      </UiRow>
      <UiRow icon="stack" :label="t('profile.account.glass')" data-testid="profile.glassRow">
        <template #trailing>
          <UiSegmented v-model="glassLevel" compact :options="glassOptions" :label="t('profile.account.glass')" testid="profile.glass" />
        </template>
      </UiRow>
      <UiRow class="flex-wrap gap-y-sm py-sm" icon="book" :label="t('profile.account.readingLayout')" data-testid="profile.readingLayoutRow">
        <template #trailing>
          <UiSegmented
            class="ml-auto"
            :model-value="cards.layout"
            compact
            :options="layoutOptions"
            :label="t('profile.account.readingLayout')"
            testid="profile.readingLayout"
            @update:model-value="cards.set"
          />
        </template>
      </UiRow>
    </UiRowGroup>
  </section>
</template>
