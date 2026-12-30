<script setup lang="ts">
// The Settings end group: Sign out and Delete account, with their existing confirms unchanged.
// Signing out deletes writes still waiting to sync (a shared phone), so with any waiting it asks
// first: Sync first, Sign out anyway, Cancel. Delete account is online only, behind a Confirm that
// names waiting writes and says what goes and that it cannot be undone; afterwards she is on Sign in.
import { useSessionStore } from '~/stores/session'
import { useSyncStore } from '~/stores/sync'

const { t } = useI18n()
const session = useSessionStore()
const sync = useSyncStore()
const online = useOnline()

/** The question before signing out with changes waiting to sync; their number when it was asked. */
const unsynced = ref(0)
const asking = computed({
  get: () => unsynced.value > 0,
  set: (value) => {
    if (!value) unsynced.value = 0
  },
})
const syncing = ref(false)
const syncFailed = ref(false)

function askSignOut() {
  syncFailed.value = false
  if (sync.pending) unsynced.value = sync.pending
  else void signOut()
}

/** The Delete account Confirm; the number of unsynced changes when it was asked. */
const deleting = ref(false)
const deleteUnsynced = ref(0)
const deleteFailed = ref(false)

function askDelete() {
  deleteFailed.value = false
  deleteUnsynced.value = sync.pending
  deleting.value = true
}

async function deleteAccount() {
  deleteFailed.value = false
  const error = await session.deleteAccount()
  if (error) {
    deleteFailed.value = true
    return
  }
  deleting.value = false
  await navigateTo('/sign-in')
}

async function signOut() {
  unsynced.value = 0
  await session.signOut()
  await navigateTo('/sign-in')
}

/** Sync first: the waiting changes go now; once none is left, she is signed out. */
async function syncFirst() {
  syncing.value = true
  syncFailed.value = false
  try {
    if (await sync.syncNow()) await signOut()
    else {
      syncFailed.value = true
      unsynced.value = sync.pending
    }
  } finally {
    syncing.value = false
  }
}
</script>

<template>
  <section
    class="flex flex-col gap-sm"
    data-testid="settings.session"
  >
    <UiRowGroup>
      <UiRow
        as="button"
        icon="signOut"
        :label="t('profile.account.signOut')"
        data-testid="profile.signOut"
        @click="askSignOut"
      />
      <UiRow
        as="button"
        icon="trash"
        tone="danger"
        :label="t('profile.account.delete')"
        :disabled="!online"
        class="disabled:opacity-50"
        data-testid="profile.delete"
        @click="askDelete"
      >
        <span
          v-if="!online"
          class="text-ink-muted"
        >{{ t('common.offline') }}</span>
      </UiRow>
    </UiRowGroup>
    <UiConfirm
      v-model:open="asking"
      :title="t('profile.signOutUnsynced.title', { count: unsynced }, unsynced)"
      :text="t('profile.signOutUnsynced.text', unsynced)"
      :alternative="online ? (syncing ? t('profile.signOutUnsynced.syncing') : t('profile.signOutUnsynced.syncFirst')) : undefined"
      :action="t('profile.signOutUnsynced.signOut')"
      :busy="syncing"
      :error="syncFailed ? t('profile.signOutUnsynced.failed') : null"
      testid="signOutUnsynced"
      @alternative="syncFirst"
      @confirm="signOut"
    />
    <UiConfirm
      v-model:open="deleting"
      :title="t('profile.deleteAccount.title')"
      :text="t('profile.deleteAccount.text') + (deleteUnsynced ? ' ' + t('profile.deleteAccount.unsynced', { count: deleteUnsynced }, deleteUnsynced) : '')"
      :action="t('profile.deleteAccount.action')"
      :busy="session.deleting"
      :offline="!online"
      :error="deleteFailed ? t('profile.deleteAccount.failed') : null"
      testid="deleteAccount"
      @confirm="deleteAccount"
    />
  </section>
</template>
