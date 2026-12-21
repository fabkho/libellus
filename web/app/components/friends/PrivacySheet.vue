<script setup lang="ts">
// Her privacy (social v1, U1; Settings → Friends → Privacy). Public account by default: while public,
// any signed-in member who is not blocked can see the sections switched on below and follow at once;
// the follow link only helps them find her profile. Turning the switch on (private) writes at once;
// turning it off (public) asks first, accepting every request waiting. Then what others see, seven
// switches written one by one as she turns them,
// what never shows, and Blocked, which opens the list of members she blocked. Every change is what the
// database answered (stores/social.ts); offline the switches say so and wait. Until her settings load
// (or when they fail) the sheet shows a neutral loading or unavailable state, never a guessed answer.
import { SOCIAL_SECTIONS } from '~/data/social'
import { useSocialStore } from '~/stores/social'
import { blockedValue, privateChange } from '~/utils/friendsRows'

const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const social = useSocialStore()
const online = useOnline()

watch(open, (isOpen) => {
  if (!isOpen) return
  social.clearError('privacy')
  social.clearError('load')
  void social.load()
  void social.loadBlocked()
})

const sectionsId = useId()
const disabled = computed(() => !online.value || social.busy || !social.mine)
const blockedOpen = ref(false)
const goingPublic = ref(false)

async function togglePrivate() {
  if (!social.mine || disabled.value) return
  const change = privateChange(social.mine.private, !social.mine.private)
  if (change === 'confirm') {
    social.clearError('privacy')
    goingPublic.value = true
  } else if (change === 'write') void social.setPrivate(true)
}
async function goPublic() {
  if (await social.setPrivate(false)) goingPublic.value = false
}
function toggle(section: (typeof SOCIAL_SECTIONS)[number]) {
  if (!social.mine || disabled.value) return
  void social.setSections({ [section]: !social.mine.sections[section] })
}

const blockedCount = computed(() => blockedValue(social.blocked?.length ?? null))
const error = computed(() => (social.errors.privacy && social.errors.privacy !== 'offline' ? t('privacy.error') : null))
const loadError = computed(() => (social.errors.load && social.errors.load !== 'offline' ? t('privacy.loadError') : null))

function retry() {
  social.clearError('load')
  void social.load(true)
}
</script>

<template>
  <UiSheet v-model:open="open" :title="t('privacy.title')" :action="t('privacy.done')" testid="privacy" @action="open = false">
    <div class="flex flex-col gap-lg pt-xs pb-lg">
      <template v-if="social.mine">
        <div class="flex flex-col gap-sm">
          <UiRowGroup>
            <UiRow
              as="button"
              role="switch"
              :aria-checked="social.mine.private"
              :label="t('privacy.private')"
              :disabled="disabled"
              class="disabled:opacity-50"
              data-testid="privacy.private"
              @click="togglePrivate"
            >
              <span v-if="!online" class="text-ink-muted">{{ t('common.offline') }}</span>
              <UiSwitch :on="social.mine.private" />
            </UiRow>
          </UiRowGroup>
          <p class="px-xs text-footnote text-ink-faint">{{ t('privacy.privateHint') }}</p>
        </div>

        <div class="flex flex-col gap-sm">
          <span :id="sectionsId" class="eyebrow">{{ t('privacy.sections') }}</span>
          <UiRowGroup role="group" :aria-labelledby="sectionsId">
            <UiRow
              v-for="section in SOCIAL_SECTIONS"
              :key="section"
              as="button"
              role="switch"
              :aria-checked="social.mine.sections[section]"
              :label="t(`privacy.section.${section}`)"
              :disabled="disabled"
              class="disabled:opacity-50"
              :data-testid="`privacy.section.${section}`"
              @click="toggle(section)"
            >
              <span v-if="!online" class="text-ink-muted">{{ t('common.offline') }}</span>
              <UiSwitch :on="social.mine.sections[section]" />
            </UiRow>
          </UiRowGroup>
          <p class="px-xs text-footnote text-ink-faint">{{ t('privacy.never') }}</p>
        </div>

        <p v-if="error && !goingPublic" class="text-footnote text-error" role="alert" data-testid="privacy.error">{{ error }}</p>
      </template>
      <p v-else-if="!social.errors.load" class="py-md text-center text-subhead text-ink-muted" role="status" data-testid="privacy.loading">{{ t('privacy.loading') }}</p>
      <div v-else class="flex flex-col items-center gap-md py-md text-center" data-testid="privacy.loadError">
        <p class="text-subhead text-ink-muted">{{ social.errors.load === 'offline' ? t('privacy.offline') : loadError }}</p>
        <UiButton v-if="social.errors.load !== 'offline'" tone="secondary" size="md" :disabled="social.busy" data-testid="privacy.retry" @click="retry">{{ t('privacy.retry') }}</UiButton>
      </div>

      <UiRowGroup>
        <UiRow
          as="button"
          :label="t('privacy.blocked')"
          :disabled="!social.blocked && !!social.errors.blocked"
          class="disabled:opacity-50"
          chevron
          data-testid="privacy.blocked"
          @click="blockedOpen = true"
        >
          <span v-if="social.blocked" class="text-ink-muted" data-testid="privacy.blockedValue">{{ blockedCount ?? t('privacy.blockedNone') }}</span>
          <span v-else-if="!online" class="text-ink-muted" data-testid="privacy.blockedOffline">{{ t('common.offline') }}</span>
        </UiRow>
      </UiRowGroup>
    </div>
  </UiSheet>

  <FriendsBlockedSheet v-model:open="blockedOpen" />

  <UiConfirm
    v-model:open="goingPublic"
    :title="t('privacy.goPublicTitle')"
    :text="t('privacy.goPublicText')"
    :action="t('privacy.goPublicConfirm')"
    tone="primary"
    :busy="social.busy"
    :offline="!online"
    :error="error"
    testid="goPublic"
    @confirm="goPublic"
  />
</template>
