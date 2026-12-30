<script setup lang="ts">
// "Chapter count" (docs/plans/book-notes.md part 2.2; docs/parity.md, *Notes page*): the count was typed wrong once, and the chapters exist. Unlike
// *Add chapters* this changes the count itself, in either direction (1…300), and it calls the function the page says she may:
// `setChapterCount` while no chapter of the Book holds a note (`chapterEdit: 'free'`), `ownerSetChapterCount` for the instance owner
// (`'override'`). Prefilled with the count there is; a refusal stays in the sheet, worded, and the sheet stays open. Nothing is sent offline.
import { CHAPTERS_MAX, type NoteErrorCode, type NotesRoom } from '~/data/notes'
import { noteErrorKey } from '~/utils/notes'
import { useNotesStore } from '~/stores/notes'

const props = defineProps<{ bookId: string; room: NotesRoom; chapterEdit: 'free' | 'override' }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const store = useNotesStore()
const online = useOnline()

const text = ref('')
const busy = ref(false)
const error = ref<NoteErrorCode | null>(null)

/** The number typed, or null while it is empty or not a number in range. */
const count = computed(() => {
  const digits = text.value.replace(/\D/g, '')
  if (!digits) return null
  const n = Number(digits)
  return n >= 1 && n <= CHAPTERS_MAX ? n : null
})
const tooMany = computed(() => /^\d+$/.test(text.value.trim()) && Number(text.value) > CHAPTERS_MAX)

watch(open, (now) => {
  if (!now) return
  text.value = String(props.room.chapterCount)
  error.value = null
  busy.value = false
})

async function save() {
  if (count.value === null || busy.value) return
  busy.value = true
  // The owner's way in may remove chapters that hold no note below the highest one that does; the member's is refused outright.
  error.value =
    props.chapterEdit === 'override'
      ? await store.ownerSetChapterCount(props.room.id, count.value)
      : await store.setChapterCount(props.bookId, count.value)
  busy.value = false
  if (!error.value) open.value = false
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    :title="t('notes.editCount.title')"
    :action="busy ? t('notes.editCount.saving') : t('notes.editCount.action')"
    :action-disabled="count === null || busy || !online"
    testid="notes.editCount"
    @action="save"
  >
    <div class="flex flex-col gap-md pt-xs pb-lg">
      <UiField
        id="notes-edit-count"
        v-model="text"
        data-autofocus
        :label="t('notes.editCount.label')"
        :error="tooMany ? t('notes.error.invalid_count') : null"
        inputmode="numeric"
        pattern="[0-9]*"
        autocomplete="off"
        class="figures"
        data-testid="notes.editCount.field"
      />
      <p
        v-if="chapterEdit === 'override'"
        class="text-footnote text-ink-faint"
        data-testid="notes.editCount.owner"
      >
        {{ t('notes.editCount.owner') }}
      </p>
      <p
        v-if="!online"
        class="text-footnote text-ink-faint"
        data-testid="notes.editCount.offline"
      >
        {{ t('common.offline') }}
      </p>
      <p
        v-if="error"
        class="text-footnote text-error"
        role="alert"
        data-testid="notes.editCount.error"
      >
        {{ t(noteErrorKey(error)) }}
      </p>
    </div>
  </UiSheet>
</template>
