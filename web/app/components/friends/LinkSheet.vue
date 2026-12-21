<script setup lang="ts">
// Her follow link (social v1, U1; Settings → Friends → Your follow link): a way to find and share her
// profile, not an access boundary (any signed-in member can reach a public profile; a private account
// approves followers). What following does depends on her account (private: they ask; public: they
// follow at once), then the link in mono, Share link (the
// platform's share sheet, the clipboard where there is none), Copy, and New link behind a Confirm (the
// old one dies at once). Above them the link as a QR code (FriendsLinkQr), to scan in person. The link exists from the first time she opens Friends, private or public. Until her settings load (or when they fail) the sheet shows a neutral loading or unavailable state, never a guessed answer.
import { followLink } from '~/data/social'
import { useSocialStore } from '~/stores/social'
import { copyLink, shareLink, type ShareOutcome } from '~/utils/shareLink'
import { canonicalOrigin } from '~/utils/siteOrigin'

const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const social = useSocialStore()
const online = useOnline()

watch(open, (isOpen) => {
  if (!isOpen) return
  social.clearError('link')
  social.clearError('load')
  outcome.value = null
  void social.load()
})

const url = computed(() => (social.mine && import.meta.client ? followLink(canonicalOrigin(window.location.origin), social.mine.link) : null))
const disabled = computed(() => !online.value || social.busy || !social.mine)

/** What the last Share or Copy did, said politely ("Copied."). */
const outcome = ref<ShareOutcome | null>(null)

async function share() {
  if (!url.value) return
  outcome.value = await shareLink({ url: url.value, text: t('followLink.shareText') }, navigator)
}
async function copy() {
  if (!url.value) return
  outcome.value = await copyLink(url.value, navigator)
}

const renewing = ref(false)
async function renew() {
  if (await social.renewLink()) {
    renewing.value = false
    outcome.value = null
  }
}
const error = computed(() => (social.errors.link && social.errors.link !== 'offline' ? t('privacy.error') : null))
const loadError = computed(() => (social.errors.load && social.errors.load !== 'offline' ? t('followLink.loadError') : null))

function retry() {
  social.clearError('load')
  void social.load(true)
}
</script>
<template>
  <UiSheet v-model:open="open" :title="t('followLink.title')" :action="t('privacy.done')" testid="followLink" @action="open = false">
    <div class="flex flex-col gap-md pt-xs pb-lg">
      <p v-if="social.mine" class="text-body text-ink">{{ social.mine.private ? t('followLink.textPrivate') : t('followLink.textPublic') }}</p>
      <p v-else-if="!social.errors.load" class="py-md text-center text-subhead text-ink-muted" role="status" data-testid="followLink.loading">{{ t('followLink.loading') }}</p>
      <div v-else class="flex flex-col items-center gap-md py-md text-center" data-testid="followLink.loadError">
        <p class="text-subhead text-ink-muted">{{ social.errors.load === 'offline' ? t('followLink.offline') : loadError }}</p>
        <UiButton v-if="social.errors.load !== 'offline'" tone="secondary" size="md" :disabled="social.busy" data-testid="followLink.retry" @click="retry">{{ t('followLink.retry') }}</UiButton>
      </div>

      <p class="figures min-h-(--size-touch) rounded-md bg-fill px-md py-sm text-caption break-all text-ink-muted" data-testid="followLink.value">{{ url ?? (online ? '' : t('followLink.offline')) }}</p>

      <!-- Only with a link: offline, or before it is known, there is nothing to draw. -->
      <FriendsLinkQr :url="url" />

      <UiButton block tone="primary" :disabled="!url" data-testid="followLink.share" @click="share">
        <UiIcon name="share" :size="18" />{{ t('followLink.share') }}
      </UiButton>
      <div class="grid grid-cols-2 gap-sm">
        <UiButton block tone="secondary" size="md" :disabled="!url" data-testid="followLink.copy" @click="copy">
          <UiIcon name="copy" :size="16" />{{ t('followLink.copy') }}
        </UiButton>
        <UiButton
          block
          tone="secondary"
          size="md"
          :disabled="disabled"
          :offline="!online"
          data-testid="followLink.renew"
          @click="renewing = true"
        >
          {{ t('followLink.renew') }}
        </UiButton>
      </div>

      <p class="min-h-(--text-footnote--line-height) text-footnote text-ink-muted" role="status" data-testid="followLink.outcome">
        {{ outcome === 'copied' ? t('followLink.copied') : outcome === 'failed' ? t('followLink.failed') : '' }}
      </p>
      <p v-if="error && !renewing" class="text-footnote text-error" role="alert" data-testid="followLink.error">{{ error }}</p>
      <p class="text-footnote text-ink-faint">{{ t('followLink.renewHint') }}</p>
    </div>
  </UiSheet>

  <UiConfirm
    v-model:open="renewing"
    :title="t('followLink.renewTitle')"
    :text="t('followLink.renewText')"
    :action="t('followLink.renewConfirm')"
    :busy="social.busy"
    :offline="!online"
    :error="error"
    testid="renewFollowLink"
    @confirm="renew"
  />
</template>
