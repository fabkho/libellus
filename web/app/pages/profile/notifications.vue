<script setup lang="ts">
// Notifications settings (docs/plans/push-notifications.md §6.1): this device's state and enable action, per-category
// switches (all on after an explicit opt-in, each and the master switch off-able), and the daily goal reminder's
// time and quiet hours. Permission asks only on the member's tap; gated by NUXT_PUBLIC_NOTIFICATIONS.
import { deviceTimezone, validatePrefsPatch } from '~/data/notifications'
import { notificationsAllowed } from '~/utils/notificationsFlag'

definePageMeta({
  layout: 'tabs',
  screen: 'notifications',
  pushed: true,
  validate: () => notificationsAllowed(
    useRuntimeConfig().public.notifications,
    useSessionStore().member?.id,
    useRuntimeConfig().public.shelfOwnerId,
  ),
})

const { t } = useI18n()
const router = useRouter()
const store = useNotificationsStore()
const online = useOnline()

useHead({ title: () => `${t('notifications.title')} · ${t('app.name')}` })

function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/profile/settings')
}

onMounted(() => void store.refresh())

const categories = computed(() => store.categories)
const device = computed(() => store.device)
const hasDailyGoal = computed(() => store.effective.has_daily_goal)
const canEditReminder = computed(() => store.configured && hasDailyGoal.value)
const timezoneLabel = computed(() => store.effective.timezone ?? deviceTimezone() ?? t('notifications.reminder.timezoneUnknown'))

const timeDraft = ref('19:00')
const quietStartDraft = ref('21:00')
const quietEndDraft = ref('08:00')

watch(
  [() => store.effective.goal_reminder_time, () => store.effective.quiet_start, () => store.effective.quiet_end],
  ([time, quietStart, quietEnd]) => {
    timeDraft.value = time
    quietStartDraft.value = quietStart
    quietEndDraft.value = quietEnd
  },
  { immediate: true },
)

const reminderPatch = computed(() => ({
  goal_reminder_time: timeDraft.value,
  quiet_start: quietStartDraft.value,
  quiet_end: quietEndDraft.value,
}))
const reminderError = computed(() => validatePrefsPatch(reminderPatch.value, store.effective))
const reminderDirty = computed(() =>
  timeDraft.value !== store.effective.goal_reminder_time
  || quietStartDraft.value !== store.effective.quiet_start
  || quietEndDraft.value !== store.effective.quiet_end)
const canSaveReminder = computed(() => online.value && canEditReminder.value && reminderDirty.value && reminderError.value === null && !store.saving)

function saveReminder() {
  if (!canSaveReminder.value) return
  void store.saveGoalReminder({ time: timeDraft.value, quietStart: quietStartDraft.value, quietEnd: quietEndDraft.value })
}

const saveErrorKey = computed(() => store.saveError ? `notifications.error.${store.saveError}` : null)
const loadErrorKey = computed(() => store.loadError ? `notifications.error.${store.loadError}` : null)
const deviceProblemKey = computed(() => store.deviceProblem ? `notifications.device.problem.${store.deviceProblem}` : null)
const deviceNoteKey = computed(() => `notifications.device.note.${device.value}`)
const deviceStateKey = computed(() => `notifications.device.state.${device.value}`)
</script>

<template>
  <div
    class="relative min-h-dvh pb-xl"
    data-testid="notifications"
  >
    <UiTopBar
      :back-label="t('notifications.back')"
      back-testid="notifications.back"
      @back="back"
    />

    <header class="px-screen pt-bar">
      <h1
        class="text-large-title break-words"
        data-testid="notifications.title"
      >
        {{ t('notifications.title') }}
      </h1>
      <p
        class="mt-xs text-subhead text-ink-muted"
        data-testid="notifications.intro"
      >
        {{ t('notifications.intro') }}
      </p>
    </header>

    <div class="flex flex-col gap-lg px-screen pt-lg">
      <!-- This device -->
      <section
        class="flex flex-col gap-sm"
        data-testid="notifications.device"
        :data-state="device"
      >
        <h2
          class="eyebrow"
          data-testid="notifications.device.heading"
        >
          {{ t('notifications.device.title') }}
        </h2>
        <UiRowGroup>
          <UiRow
            icon="bell"
            :label="t('notifications.device.label')"
            data-testid="notifications.device.status"
          >
            <span
              class="text-ink-muted"
              data-testid="notifications.device.value"
            >{{ t(deviceStateKey) }}</span>
          </UiRow>
        </UiRowGroup>
        <p
          class="px-xs text-footnote text-ink-muted"
          data-testid="notifications.device.note"
        >
          {{ t(deviceNoteKey) }}
        </p>
        <p
          class="sr-only"
          role="status"
          data-testid="notifications.device.say"
        >
          {{ store.said ? t(`notifications.device.said.${store.said}`) : '' }}
        </p>
        <UiButton
          v-if="device === 'off'"
          block
          tone="secondary"
          class="device-action"
          :offline="!online"
          :disabled="store.deviceBusy || !online"
          data-testid="notifications.device.enable"
          @click="store.enableDevice()"
        >
          <UiIcon
            name="bell"
            :size="18"
            class="shrink-0"
          />
          <span class="device-action__label">{{ t('notifications.device.enable') }}</span>
        </UiButton>
        <UiButton
          v-else-if="device === 'on'"
          block
          tone="secondary"
          class="device-action"
          :offline="!online"
          :disabled="store.deviceBusy || !online"
          data-testid="notifications.device.disable"
          @click="store.disableDevice()"
        >
          <span class="device-action__label">{{ t('notifications.device.disable') }}</span>
        </UiButton>
        <p
          v-if="deviceProblemKey"
          class="px-xs text-center text-caption text-error"
          role="alert"
          data-testid="notifications.device.problem"
        >
          {{ t(deviceProblemKey) }}
        </p>
      </section>

      <!-- What I get -->
      <section
        class="flex flex-col gap-sm"
        data-testid="notifications.categories"
      >
        <h2
          class="eyebrow"
          data-testid="notifications.categories.heading"
        >
          {{ t('notifications.categories.title') }}
        </h2>
        <p
          class="px-xs text-footnote text-ink-muted"
          data-testid="notifications.categories.intro"
        >
          {{ t('notifications.categories.intro') }}
        </p>
        <p
          v-if="!store.configured && store.prefs"
          class="px-xs text-footnote text-ink-muted"
          data-testid="notifications.categories.offHint"
        >
          {{ t('notifications.categories.offHint') }}
        </p>
        <p
          v-if="loadErrorKey"
          class="px-xs text-caption text-error"
          role="alert"
          data-testid="notifications.loadError"
        >
          {{ t(loadErrorKey) }}
        </p>
        <UiRowGroup>
          <UiRow
            as="button"
            role="switch"
            icon="bell"
            :aria-checked="store.allOn"
            :label="t('notifications.categories.all')"
            :disabled="!online || store.saving"
            class="disabled:opacity-50"
            data-testid="notifications.all"
            @click="store.setAll(!store.allOn)"
          >
            <UiSwitch :on="store.allOn" />
          </UiRow>
          <UiRow
            v-for="key in categories"
            :key="key"
            as="button"
            role="switch"
            :aria-checked="store.effective[key]"
            :label="t(`notifications.categories.labels.${key}`)"
            :disabled="!online || store.saving || !store.configured || (key === 'reading_goal' && !hasDailyGoal)"
            class="disabled:opacity-50"
            :data-testid="`notifications.category.${key}`"
            @click="store.toggleCategory(key, !store.effective[key])"
          >
            <UiSwitch :on="store.effective[key]" />
          </UiRow>
        </UiRowGroup>
        <p
          v-if="!hasDailyGoal"
          class="px-xs text-footnote text-ink-faint"
          data-testid="notifications.categories.goalHint"
        >
          {{ t('notifications.categories.goalNeedsGoal') }}
        </p>
        <p
          v-if="saveErrorKey"
          class="px-xs text-caption text-error"
          role="alert"
          data-testid="notifications.saveError"
        >
          {{ t(saveErrorKey) }}
        </p>
      </section>

      <!-- Reading goal reminder -->
      <section
        class="flex flex-col gap-md"
        data-testid="notifications.reminder"
      >
        <h2
          class="eyebrow"
          data-testid="notifications.reminder.heading"
        >
          {{ t('notifications.reminder.title') }}
        </h2>
        <p
          class="px-xs text-footnote text-ink-muted"
          data-testid="notifications.reminder.intro"
        >
          {{ t('notifications.reminder.intro') }}
        </p>
        <p
          v-if="!hasDailyGoal"
          class="px-xs text-footnote text-ink-faint"
          data-testid="notifications.reminder.noGoal"
        >
          {{ t('notifications.reminder.noGoal') }}
        </p>
        <form
          class="flex flex-col gap-md"
          novalidate
          @submit.prevent="saveReminder"
        >
          <UiField
            id="notifications-reminder-time"
            v-model="timeDraft"
            type="time"
            :label="t('notifications.reminder.time')"
            :disabled="!canEditReminder || store.saving"
            data-testid="notifications.reminder.time"
          />
          <UiField
            id="notifications-reminder-quiet-start"
            v-model="quietStartDraft"
            type="time"
            :label="t('notifications.reminder.quietStart')"
            :disabled="!canEditReminder || store.saving"
            data-testid="notifications.reminder.quietStart"
          />
          <UiField
            id="notifications-reminder-quiet-end"
            v-model="quietEndDraft"
            type="time"
            :label="t('notifications.reminder.quietEnd')"
            :disabled="!canEditReminder || store.saving"
            data-testid="notifications.reminder.quietEnd"
          />
          <p
            v-if="reminderError && canEditReminder"
            class="px-xs text-footnote text-error"
            role="alert"
            data-testid="notifications.reminder.error"
          >
            {{ t(`notifications.error.${reminderError}`) }}
          </p>
          <p
            class="px-xs text-footnote text-ink-faint"
            data-testid="notifications.reminder.timezone"
          >
            {{ t('notifications.reminder.timezone', { timezone: timezoneLabel }) }}
          </p>
          <UiButton
            type="submit"
            block
            tone="secondary"
            :offline="!online"
            :disabled="!canSaveReminder"
            data-testid="notifications.reminder.save"
          >
            {{ t('notifications.reminder.save') }}
          </UiButton>
        </form>
      </section>

      <p
        class="px-xs text-footnote text-ink-faint"
        data-testid="notifications.privacy"
      >
        {{ t('notifications.privacy') }}<NuxtLink
          to="/privacy"
          class="text-accent-ink underline underline-offset-2"
          data-testid="notifications.privacyLink"
        >{{ t('notifications.privacyLink') }}</NuxtLink>
      </p>
    </div>
  </div>
</template>

<style scoped>
/*
 * Long localized copy and 200% text wrap inside the pill; shared UiButton stays unchanged for other screens.
 * Doubled class beats UiButton's own scoped `.ui-button { white-space: nowrap }` regardless of stylesheet order.
 */
.device-action.device-action {
  height: auto;
  min-width: 0;
  min-height: var(--size-button);
  padding-block: var(--spacing-sm);
  white-space: normal;
  text-align: center;
}
.device-action__label {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
