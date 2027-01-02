<script setup lang="ts">
// The name sheet: a new Collection, or a new name for one. One field with the keyboard up (focused in the tap that opened the sheet, see UiSheet), Create / Save at the top right like every sheet, Enter doing the same.
// A name she already uses (in any case) or a blank one is named under the field; the sheet stays open.
import { NAME_MAX } from '~/data/collections'
import { useCollectionsStore } from '~/stores/collections'

const emit = defineEmits<{ saved: [id: string, mode: 'create' | 'rename'] }>()

const { t } = useI18n()
const collections = useCollectionsStore()
// A new name works offline too: it waits to sync (#93). A new Collection needs
// the connection: offline the action says so instead (#15).
const online = useOnline()

const open = computed({
  get: () => collections.naming !== null,
  set: (value) => {
    if (!value) collections.closeNaming()
  },
})

// Kept while the sheet slides away, so its title does not flip mid-exit.
const mode = ref<'create' | 'rename'>('create')
watch(
  () => collections.naming,
  (naming) => {
    if (naming) mode.value = naming.mode
  },
)
const createOffline = computed(() => !online.value && mode.value === 'create')
const name = toRef(collections, 'name')

async function save() {
  const naming = collections.naming
  const id = await collections.submitName()
  if (id && naming) emit('saved', id, naming.mode)
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="t(mode === 'create' ? 'collections.new' : 'collections.rename')"
    testid="collectionName"
    :action="createOffline ? t('common.offline') : t(mode === 'create' ? 'collections.create' : 'collections.save')"
    :action-disabled="collections.nameBusy || !name.trim() || createOffline"
    @action="save"
  >
    <form
      novalidate
      class="pt-xs pb-lg"
      @submit.prevent="save"
    >
      <UiRowGroup>
        <label class="relative flex h-(--size-row) items-center gap-ms px-inset text-body transition-colors duration-(--duration-quick) ease-standard focus-within:bg-accent-soft">
          <span
            class="shrink-0"
            :class="collections.nameError ? 'text-error' : 'text-ink-muted'"
          >{{ t('collections.nameLabel') }}</span>
          <!-- data-autofocus: UiSheet focuses it once the sheet has finished
               rising, so the keyboard does not arrive mid-rise. -->
          <input
            v-model="name"
            data-autofocus
            type="text"
            :maxlength="NAME_MAX"
            autocapitalize="sentences"
            autocomplete="off"
            enterkeyhint="done"
            :placeholder="t('collections.namePlaceholder')"
            :aria-invalid="collections.nameError ? true : undefined"
            class="min-w-0 flex-1 bg-transparent text-right text-ink caret-accent outline-none placeholder:text-ink-faint"
            data-testid="collectionName.input"
          >
        </label>
      </UiRowGroup>
      <p
        v-if="collections.nameError"
        class="mt-ms px-xs text-caption text-error"
        role="alert"
        data-testid="collectionName.error"
      >
        {{ t(`collections.error.${collections.nameError}`) }}
      </p>
    </form>
  </UiSheet>
</template>
