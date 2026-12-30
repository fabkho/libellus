<script setup lang="ts">
// The Share group on Settings: her public reading page and the two kinds of links she keeps. All
// three rows open their existing sheets; the stores read when Settings opens.
import { useLinkTemplatesStore } from '~/stores/linkTemplates'
import { useProfileLinksStore } from '~/stores/profileLinks'
import { useSharingStore } from '~/stores/sharing'

const { t } = useI18n()
const sharing = useSharingStore()
const links = useLinkTemplatesStore()
const profileLinks = useProfileLinksStore()
const open = ref(false)
const linking = ref(false)
const socialLinking = ref(false)
onMounted(() => {
  void sharing.load()
  void links.load()
  void profileLinks.load()
})

const linkCount = computed(() => links.own?.length ?? 0)
const socialCount = computed(() => profileLinks.own?.links.length ?? 0)
</script>

<template>
  <section
    id="share"
    class="flex flex-col gap-sm"
    data-testid="settings.share"
  >
    <h2
      class="eyebrow"
      data-testid="settings.shareHeading"
    >
      {{ t('sharing.title') }}
    </h2>
    <UiRowGroup>
      <UiRow
        as="button"
        icon="share"
        :label="t('sharing.row')"
        chevron
        data-testid="profile.readingPage"
        @click="open = true"
      >
        <span
          v-if="sharing.settings"
          :class="sharing.settings.token ? 'text-ink-muted' : 'text-ink-faint'"
          data-testid="profile.readingPageValue"
        >
          {{ sharing.settings.token ? t('sharing.rowOn') : t('sharing.rowOff') }}
        </span>
      </UiRow>
      <UiRow
        as="button"
        icon="globe"
        :label="t('links.row')"
        chevron
        data-testid="profile.links"
        @click="linking = true"
      >
        <span
          :class="linkCount ? 'figures text-ink-muted' : 'text-ink-faint'"
          data-testid="profile.linksValue"
        >{{ linkCount || t('links.rowNone') }}</span>
      </UiRow>
      <UiRow
        as="button"
        icon="people"
        :label="t('socialLinks.row')"
        chevron
        data-testid="profile.socialLinks"
        @click="socialLinking = true"
      >
        <span
          :class="socialCount ? 'figures text-ink-muted' : 'text-ink-faint'"
          data-testid="profile.socialLinksValue"
        >{{ socialCount || t('socialLinks.rowNone') }}</span>
      </UiRow>
    </UiRowGroup>
    <SharingSheet v-model:open="open" />
    <ProfileLinksSheet v-model:open="linking" />
    <ProfileSocialLinksSheet v-model:open="socialLinking" />
  </section>
</template>
