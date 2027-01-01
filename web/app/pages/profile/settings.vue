<script setup lang="ts">
// Settings, pushed from the gear in the Profile's top bar: one list in the mocked order — Friends, Share, Account, Customization (every member), Owner (the owner only), then Sign out / Delete account and Version · What's new.
// The groups own their rows, stores and sheets; this page owns only navigation and the Photo and Name sheets their rows ask for. Back is the router's ordinary back, with the Profile as fallback.
definePageMeta({ layout: 'tabs', screen: 'settings', pushed: true })

const { t } = useI18n()
const router = useRouter()
const whatsNew = useWhatsNew()
useHead({ title: () => `${t('settings.title')} · ${t('app.name')}` })

function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/profile')
}

const photo = useTemplateRef<{ start: () => void }>('photo')
const naming = ref(false)
</script>

<template>
  <div
    class="relative min-h-dvh pb-xl"
    data-testid="settings"
  >
    <UiTopBar
      :back-label="t('settings.back')"
      back-testid="settings.back"
      @back="back"
    />

    <header class="px-screen pt-bar">
      <h1
        class="text-large-title"
        data-testid="settings.title"
      >
        {{ t('settings.title') }}
      </h1>
      <p
        class="mt-xs text-subhead text-ink-muted"
        data-testid="settings.intro"
      >
        {{ t('settings.intro') }}
      </p>
    </header>

    <div class="flex flex-col gap-lg px-screen pt-lg">
      <div
        class="flex flex-col gap-lg"
        data-testid="settings.groups"
      >
        <ProfileFriends />
        <ProfileSharing />
        <ProfileNotifications />
        <ProfileAccount
          @photo="photo?.start()"
          @name="naming = true"
        />
        <ProfileCustomization />
        <ProfileOwner />
        <ProfileSession />
      </div>
      <button
        v-if="whatsNew.notes.version"
        type="button"
        class="figures mx-auto min-h-(--size-touch) px-sm text-caption text-ink-faint hover:text-ink-muted"
        data-testid="profile.whatsNew"
        @click="whatsNew.show()"
      >
        {{ t('profile.account.version', { version: whatsNew.notes.version }) }} · <span class="text-accent-ink">{{ t('profile.account.whatsNew') }}</span>
      </button>
    </div>

    <ProfilePhoto ref="photo" />
    <ShellNameSheet v-model:open="naming" />
  </div>
</template>
