<script setup lang="ts">
// The Account group on Settings: the address over Photo, Name, Language, Ebooks, Import
// books, Edit book (the owner's), Install app, Check for new version and Contact. Photo and Name
// ask the page to open their existing sheets. Signing out and deleting account are the separate end
// group (Session.vue); owner rows are in Owner.vue; the version line is at the foot of the page.
// Appearance and Home choices (Theme, Glass, Reading cards) live in Customization.vue.
// Edit book (the owner's account only, stores/ownerBook.ts), after Import books: a shared Catalogue
// Book by ISBN, with its cover and facts edited for every member.
import { useAppUpdateStore, type UpdateResult } from '~/stores/appUpdate'
import { useAvatarStore } from '~/stores/avatar'
import { useEbooksStore } from '~/stores/ebooks'
import { useSessionStore } from '~/stores/session'
import { isShelfOwner } from '~/utils/shelfOwner'

const emit = defineEmits<{ photo: []; name: [] }>()
const { t } = useI18n()
const session = useSessionStore()
const isOwner = computed(() => isShelfOwner(session.member?.id, useRuntimeConfig().public.shelfOwnerId))
const avatar = useAvatarStore()
const online = useOnline()
onMounted(() => void avatar.load())

const installApp = useInstallHint()

// A new release of the installed app: the row looks now, and says what it found under the rows.
const appUpdate = useAppUpdateStore()
const whatsNew = useWhatsNew()
const UPDATE_RESULT: Record<UpdateResult, string> = {
  idle: '',
  checking: 'profile.account.updateChecking',
  current: 'profile.account.updateCurrent',
  available: 'profile.account.updateAvailable',
  failed: 'profile.account.updateFailed',
}
const updateResultKey = computed(() => {
  if (appUpdate.applying) return 'profile.account.updateInstalling'
  return appUpdate.result === 'available' && !appUpdate.installable ? 'profile.account.updateOnItsWay' : UPDATE_RESULT[appUpdate.result]
})

/** Look now, then install a waiting worker; a merely deployed update arrives on a later start. */
async function checkForUpdate() {
  if (appUpdate.checking || appUpdate.applying) return
  const found = await appUpdate.check({ manual: true })
  if (found === 'available') await appUpdate.apply()
}

const ebooks = useEbooksStore()
const ebooksValue = computed(() => {
  const waiting = ebooks.waiting.length
  if (waiting) return t('profile.account.ebooksNeedYou', { count: waiting }, waiting)
  return ebooks.linked.length ? String(ebooks.linked.length) : ''
})
const contacting = ref(false)
</script>

<template>
  <section
    id="account"
    class="flex flex-col gap-sm"
    data-testid="settings.account"
  >
    <div class="flex items-baseline justify-between gap-md">
      <h2
        class="eyebrow shrink-0"
        data-testid="settings.accountHeading"
      >
        {{ t('profile.account.title') }}
      </h2>
      <span
        class="figures truncate text-meta text-ink-faint"
        :title="session.member?.email"
        data-testid="profile.email"
      >{{ session.member?.email ?? '' }}</span>
    </div>
    <UiRowGroup>
      <UiRow
        as="button"
        icon="camera"
        :label="t('photo.row')"
        chevron
        :disabled="!online"
        class="disabled:opacity-50"
        data-testid="profile.photo"
        @click="emit('photo')"
      >
        <span
          v-if="!online"
          class="text-ink-muted"
        >{{ t('common.offline') }}</span>
        <UiAvatar
          v-else-if="avatar.small"
          :initials="''"
          :photo="avatar.small"
          data-testid="profile.photoValue"
        />
        <span
          v-else
          class="text-ink-faint"
          data-testid="profile.photoValue"
        >{{ t('photo.rowNone') }}</span>
      </UiRow>
      <UiRow
        as="button"
        icon="pencil"
        :label="t('account.name')"
        chevron
        data-testid="profile.name"
        @click="emit('name')"
      >
        <span
          :class="session.member?.name ? 'text-ink-muted' : 'text-ink-faint'"
          data-testid="profile.nameValue"
        >{{ session.member?.name ?? t('account.nameNone') }}</span>
      </UiRow>
      <ProfileLanguage />
      <ProfileReadingGoal />
      <UiRow
        v-if="ebooks.supported"
        to="/ebooks"
        icon="ebook"
        :label="t('profile.account.ebooks')"
        chevron
        data-testid="profile.ebooks"
      >
        <span
          v-if="ebooksValue"
          :class="ebooks.waiting.length ? 'text-ink' : 'figures text-ink-muted'"
          data-testid="profile.ebooksValue"
        >{{ ebooksValue }}</span>
      </UiRow>
      <UiRow
        to="/import"
        icon="import"
        :label="t('import.menuItem')"
        chevron
        data-testid="profile.import"
      />
      <UiRow
        v-if="isOwner"
        to="/profile/book-edit"
        icon="pencil"
        :label="t('ownerBook.row')"
        chevron
        data-testid="profile.bookEdit"
      />
      <UiRow
        v-if="installApp.canInstall.value"
        as="button"
        icon="plus"
        :label="t('profile.account.install')"
        data-testid="profile.install"
        @click="installApp.install()"
      />
      <UiRow
        as="button"
        icon="repeat"
        :label="t('profile.account.update')"
        :disabled="appUpdate.checking || appUpdate.applying"
        class="disabled:opacity-50"
        data-testid="profile.update"
        @click="checkForUpdate"
      >
        <span
          v-if="appUpdate.applying"
          class="text-ink-faint"
          data-testid="profile.updateValue"
        >{{ t('profile.account.updateInstalling') }}</span>
        <span
          v-else-if="appUpdate.checking"
          class="text-ink-faint"
          data-testid="profile.updateValue"
        >{{ t('profile.account.updateChecking') }}</span>
        <span
          v-else-if="whatsNew.notes.version"
          class="figures text-ink-muted"
          data-testid="profile.updateValue"
        >{{ whatsNew.notes.version }}</span>
      </UiRow>
      <UiRow
        as="button"
        icon="pencil"
        :label="t('contact.row')"
        chevron
        data-testid="profile.contact"
        @click="contacting = true"
      />
    </UiRowGroup>
    <!-- What the last look for a new version found. A failure is an alert, everything else a status. -->
    <div
      v-if="appUpdate.result !== 'idle'"
      class="flex items-center justify-between gap-sm px-inset"
    >
      <p
        class="text-caption"
        :class="appUpdate.result === 'failed' ? 'text-error' : 'text-ink-muted'"
        :role="appUpdate.result === 'failed' ? 'alert' : 'status'"
        :data-result="appUpdate.result"
        data-testid="profile.updateResult"
      >
        {{ t(updateResultKey) }}
      </p>
    </div>
    <ProfileContactSheet v-model:open="contacting" />
  </section>
</template>
