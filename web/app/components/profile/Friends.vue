<script setup lang="ts">
// The Friends group on Settings: her side of following. Your friends (the feed), People (how many
// requests wait), Your follow link and Privacy open the same pages and sheets as before; the Friends
// tab switch lives here now too. The social rows read when Settings opens.
import { useFriendsTabStore } from '~/stores/friendsTab'
import { useSocialStore } from '~/stores/social'
import { privacyValueKey, requestsValue } from '~/utils/friendsRows'

const { t } = useI18n()
const social = useSocialStore()
const friendsTab = useFriendsTabStore()
const linkOpen = ref(false)
const privacyOpen = ref(false)
onMounted(() => void social.load())

const waiting = computed(() => requestsValue(social.mine))
const privacy = computed(() => privacyValueKey(social.mine))
const showFriendsTab = computed({ get: () => friendsTab.enabled, set: (on: boolean) => friendsTab.set(on) })
</script>

<template>
  <section
    id="friends"
    class="flex flex-col gap-sm"
    data-testid="settings.friends"
  >
    <h2
      class="eyebrow"
      data-testid="settings.friendsHeading"
    >
      {{ t('friends.section') }}
    </h2>
    <UiRowGroup>
      <UiRow
        to="/friends"
        icon="stack"
        :label="t('friends.title')"
        chevron
        data-testid="profile.friendsRow"
      />
      <UiRow
        to="/friends/people"
        icon="people"
        :label="t('friends.people')"
        chevron
        data-testid="profile.people"
      >
        <span
          v-if="waiting"
          class="text-ink-muted"
          data-testid="profile.peopleValue"
        >{{ t('friends.peopleRequests', { count: waiting }, waiting) }}</span>
      </UiRow>
      <UiRow
        as="button"
        icon="share"
        :label="t('friends.followLink')"
        chevron
        data-testid="profile.followLink"
        @click="linkOpen = true"
      />
      <UiRow
        as="button"
        icon="lock"
        :label="t('friends.privacy')"
        chevron
        data-testid="profile.privacy"
        @click="privacyOpen = true"
      >
        <span
          v-if="privacy"
          class="text-ink-muted"
          data-testid="profile.privacyValue"
        >{{ t(privacy) }}</span>
      </UiRow>
      <UiSwitchRow
        v-model="showFriendsTab"
        icon="people"
        :label="t('profile.account.friendsTab')"
        testid="profile.friendsTab"
      />
    </UiRowGroup>
    <FriendsLinkSheet v-model:open="linkOpen" />
    <FriendsPrivacySheet v-model:open="privacyOpen" />
  </section>
</template>
