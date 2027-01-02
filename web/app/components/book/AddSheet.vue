<script setup lang="ts">
// Add to Library sheet (D add-sheet) from search + or Book Add: the Book, Status and its dates
// (AddStatusFields; #9 Want to read, Currently reading, or past read as Finished with Rating and review).
// One bottom action; an error stays in the sheet and the button retries.
import { useLibraryStore } from '~/stores/library'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const { t } = useI18n()
const library = useLibraryStore()
// Adding a Catalogue Book works offline too: it waits to sync (#93). A search
// result (its Cover still to resolve) or a Manual book says "Offline" (#15).
const online = useOnline()

const open = useOpenOnMount(
  () => library.adding !== null,
  () => library.closeAdd(),
)

// Kept while the sheet slides away, so it does not empty mid-exit.
const book = ref(library.adding)
const addOffline = computed(() => !online.value && !(book.value && 'id' in book.value && book.value.source !== 'manual'))
watch(
  () => library.adding,
  (value) => {
    if (value) book.value = value
  },
)

async function add() {
  await library.confirmAdd()
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="t('add.title')"
    testid="add"
  >
    <template v-if="book">
      <UiBookLine
        :title="book.title"
        :authors="book.authors"
        v-bind="coverImage(book, 'xs', coverHosts)"
        :thumbhash="book.coverThumbhash"
        :colors="book.coverColors"
      />

      <BookAddStatusFields
        v-model="library.addDraft"
        testid="add"
        :edition-page-count="book.pageCount"
        :error="library.addError"
        :busy="library.addBusy"
      />

      <p
        v-if="library.addError && library.addError !== 'progress_invalid'"
        class="mt-ms px-xs text-caption text-error"
        data-testid="add.error"
      >
        {{ t(`library.error.${library.addError}`) }}
      </p>

      <div class="mt-lg mb-sm">
        <UiButton
          block
          :disabled="library.addBusy"
          :offline="addOffline"
          data-testid="add.submit"
          @click="add"
        >
          <UiIcon
            name="plus"
            :size="18"
            bold
          />{{ library.addBusy ? t('add.busy') : t('add.action') }}
        </UiButton>
      </div>
    </template>
  </UiSheet>
</template>
