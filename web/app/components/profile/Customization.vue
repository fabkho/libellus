<script setup lang="ts">
// The Customization group on Settings: one row into the page where every signed-in member
// changes the appearance and Home reading cards for this device.
const { t } = useI18n()
</script>

<template>
  <section
    id="customization"
    class="flex flex-col gap-sm"
    data-testid="settings.customization"
  >
    <h2
      class="eyebrow"
      data-testid="settings.customizationHeading"
    >
      {{ t('settings.customizationHeading') }}
    </h2>
    <UiRowGroup>
      <UiRow
        to="/profile/customization"
        icon="sun"
        :label="t('customization.title')"
        chevron
        data-testid="profile.customization"
      />
    </UiRowGroup>
  </section>
</template>
