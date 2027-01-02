<script setup lang="ts">
// Contact (Account group's Contact row): a bug, feature request or something else, written to the owner inside the app, no e-mail. Kind segmented (Bug default), text one box with counter (2,000 max, 10 min, blanks ignored), and a line saying what the app attaches.
// Send is disabled while too short, sending or offline (box says "You're offline", text stays, online only, never queued). A refusal stays with its reason and Try again, text kept across closing; success shows thanks, next open empty.
// The textarea takes the keyboard once the sheet rises (data-autofocus, UiSheet). Sent via stores/feedback.ts, data/feedback.ts.
import { CONTACT_KINDS, FEEDBACK_MAX, FEEDBACK_MIN } from '~/data/feedback'
import { useFeedbackStore } from '~/stores/feedback'

const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const store = useFeedbackStore()
const online = useOnline()
const context = useFeedbackContext()

watch(open, (isOpen) => isOpen && store.begin())

const kinds = computed(() => CONTACT_KINDS.map((value) => ({ value, label: t(`contact.kind.${value}`) })))
const length = computed(() => [...store.text].length)
const label = computed(() => (store.sending ? t('contact.sending') : store.sendError ? t('contact.retry') : t('contact.send')))

async function submit() {
  if (!online.value || !store.canSend) return
  await store.send(context())
}

const areaId = useId()
const hintId = useId()
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="t('contact.title')"
    testid="contact"
  >
    <div
      v-if="store.sent"
      class="flex flex-col items-center gap-sm pt-md pb-sm text-center"
      role="status"
      data-testid="contact.done"
    >
      <UiIcon
        name="check"
        :size="28"
        class="text-accent-ink"
      />
      <p
        class="book-title text-callout"
        data-testid="contact.doneTitle"
      >
        {{ t('contact.done.title') }}
      </p>
      <p class="text-subhead text-ink-muted">
        {{ t('contact.done.text') }}
      </p>
      <UiButton
        block
        tone="secondary"
        class="mt-md"
        data-testid="contact.doneAction"
        @click="open = false"
      >
        {{ t('contact.done.action') }}
      </UiButton>
    </div>

    <form
      v-else
      novalidate
      class="flex flex-col gap-md pt-xs pb-sm"
      data-testid="contact.form"
      @submit.prevent="submit()"
    >
      <UiSegmented
        v-model="store.kind"
        :options="kinds"
        :label="t('contact.kindLabel')"
        testid="contact.kind"
      />

      <UiTextArea
        :id="areaId"
        v-model="store.text"
        :label="t('contact.label')"
        :hint="t('contact.hint', { min: FEEDBACK_MIN })"
        :placeholder="t(`contact.placeholder.${store.kind}`)"
        :maxlength="FEEDBACK_MAX"
        :disabled="store.sending"
        :aria-describedby="hintId"
        autocapitalize="sentences"
        data-autofocus
        data-testid="contact.text"
      />

      <div
        :id="hintId"
        class="flex items-start justify-between gap-md text-footnote text-ink-faint"
      >
        <p data-testid="contact.context">
          {{ t('contact.context') }}
        </p>
        <p
          class="figures shrink-0"
          :aria-label="t('contact.countLabel', { count: length, max: FEEDBACK_MAX })"
          data-testid="contact.count"
        >
          {{ t('contact.count', { count: length, max: FEEDBACK_MAX }) }}
        </p>
      </div>

      <p
        v-if="store.sendError"
        class="text-footnote text-error"
        role="alert"
        data-testid="contact.error"
      >
        {{ t(`contact.error.${store.sendError === 'offline' ? 'unknown' : store.sendError}`) }}
      </p>

      <UiButton
        type="submit"
        block
        :disabled="!store.canSend || !online"
        :aria-busy="store.sending"
        data-testid="contact.send"
      >
        {{ label }}
      </UiButton>
      <p
        v-if="!online"
        class="-mt-xs text-center text-footnote text-ink-muted"
        role="status"
        data-testid="contact.offline"
      >
        {{ t('contact.offline') }}
      </p>
    </form>
  </UiSheet>
</template>
