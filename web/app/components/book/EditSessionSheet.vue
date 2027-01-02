<script setup lang="ts">
// Edit a read (#11; history's Edit link): same rows as creating one, filled with existing values; fields follow outcome (reading: start; finished: optional start, end, Rating, review; not finished: start, stop day, reason).
// Days never future, end never before start. Save is the one action; Delete asks first (UiConfirm) and returns the Book to Want to read if it was the only read.
// A failure stays in the sheet with its reason and Save retries.
import { ABANDON_REASON_MAX_LENGTH, REVIEW_MAX_LENGTH } from '~/data/library'
import { PAGE_CEILING, ownTotal, pageCountOf } from '~/data/progress'
import { useHistoryStore } from '~/stores/history'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const { t } = useI18n()
const { relativeDay } = useDays()
const history = useHistoryStore()
// Saving works offline too: it waits to sync (#93). Deleting a read changes
// which read decides the Status, from reads the device may not all hold:
// offline it says so instead (#15).
const online = useOnline()

const open = computed({
  get: () => history.editing !== null,
  set: (value) => {
    if (!value) history.closeEdit()
  },
})

// Kept while the sheet slides away, so it does not empty mid-exit.
const target = ref(history.editing)
watch(
  () => history.editing,
  (value) => {
    if (value) target.value = value
  },
)
const entry = computed(() => target.value?.entry ?? null)
const outcome = computed(() => target.value?.session.outcome ?? null)

// Her own page count (#60): finished reads only; pageCountOf fills the field (her override, else edition's); never writes books.page_count.
// Not in SessionEdit (`update_session` has no count): a changed count makes a second call `stats.setTotal` → `set_read_total` after the edit; empty clears the override.
// Field stays text: a `type="number"` input casts its model to number, so compare/send the typed string.
const pageCountText = ref('')
function typedPageCount(value: string | number | null | undefined) {
  pageCountText.value = value === null || value === undefined ? '' : String(value)
}
const pageCountError = ref<string | null>(null)

/** Fills the field from the count that counts for this entry (once the sheet opens on a read). */
watch(
  [open, target],
  ([isOpen]) => {
    if (!isOpen) return
    const count = entry.value && outcome.value === 'finished' ? pageCountOf(entry.value) : null
    pageCountText.value = count === null ? '' : String(count)
    pageCountError.value = null
  },
  { immediate: true },
)

/** The edition's own count: what she is overriding, never what she writes. */
const editionCount = computed(() => entry.value?.book.pageCount ?? null)
/** What the field holds, as the number to send: empty (or unreadable) is null, the edition's count again. */
const pageCountTyped = computed(() => {
  const text = pageCountText.value.trim()
  if (text === '') return null
  const count = Number(text)
  return Number.isInteger(count) && count >= 1 && count <= PAGE_CEILING ? count : NaN
})
/** The quiet line under the field: what an empty one leaves, and which edition it is following. */
const pageCountHint = computed(() => {
  const edition = editionCount.value
  if (edition) return t('editSession.pageCountHint', { count: edition })
  return t('editSession.pageCountHintNone')
})

/** What the edit would store of her count, as the database keeps it (a total that only repeats the edition's is none). */
const pageCountNext = computed(() => ownTotal(pageCountTyped.value, editionCount.value))

/**
 * Save: the read's own edit first (its failure is the authoritative one), then her page count — only when it
 * would store something else than what is there now (`page_count_override`), so an edit of the dates alone
 * never writes the count, and clearing a field that had no override writes nothing either.
 */
function save() {
  pageCountError.value = null
  const typed = pageCountTyped.value
  if (Number.isNaN(typed)) {
    pageCountError.value = t('editSession.pageCountInvalid')
    return
  }
  const changed = outcome.value === 'finished' && pageCountNext.value !== (entry.value?.pageCountOverride ?? null)
  void history.confirmEdit(changed ? { pageCount: pageCountNext.value } : undefined)
}

const today = computed(() => (open.value ? isoDay() : ''))
const dateError = computed(() =>
  ['date_invalid', 'date_in_future', 'ended_before_started'].includes(history.editError ?? ''),
)
const label = computed(() =>
  history.editBusy ? t('editSession.busy') : history.editError ? t('editSession.retry') : t('editSession.action'),
)
const reviewId = useId()
const reasonId = useId()
const pageCountId = useId()

// Deleting a read: the question, and what it costs when it is the only read.
const confirming = computed({
  get: () => history.deleting !== null,
  set: (value) => {
    if (!value) history.cancelDelete()
  },
})
// What deleting costs: the Book goes back to Want to read when it is the only
// read. Kept while the question slides away, so the words do not change mid-exit.
const deleteText = ref(t('deleteSession.text'))
watch(
  () => history.deleting,
  (asked) => {
    if (!asked) return
    const only = history.sessions.get(asked.entry.id)?.length === 1
    deleteText.value = only ? `${t('deleteSession.text')} ${t('deleteSession.only')}` : t('deleteSession.text')
  },
)
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="t('editSession.title')"
    testid="editSession"
  >
    <template v-if="entry">
      <UiBookLine
        :title="entry.book.title"
        :authors="entry.book.authors"
        v-bind="coverImage(entry.book, 'xs', coverHosts)"
        :thumbhash="entry.book.coverThumbhash"
        :colors="entry.book.coverColors"
      />

      <UiRowGroup>
        <UiDateRow
          v-model="history.draft.startedOn"
          :text="history.draft.startedOn ? relativeDay(history.draft.startedOn) : undefined"
          :label="t('editSession.startedOn')"
          :placeholder="outcome ? t('editSession.notSet') : t('common.chooseDay')"
          :max="(outcome ? history.draft.endedOn : '') || today"
          :invalid="dateError"
          testid="editSession.started"
        />
        <UiDateRow
          v-if="outcome"
          v-model="history.draft.endedOn"
          :text="history.draft.endedOn ? relativeDay(history.draft.endedOn) : undefined"
          :label="t(outcome === 'finished' ? 'editSession.finishedOn' : 'editSession.stoppedOn')"
          :placeholder="t('editSession.notSet')"
          :min="history.draft.startedOn || undefined"
          :max="today"
          :invalid="dateError"
          testid="editSession.ended"
        />
      </UiRowGroup>
      <div
        v-if="outcome && history.draft.startedOn"
        class="mt-sm flex justify-end px-xs"
      >
        <button
          type="button"
          class="min-h-(--size-touch) text-caption text-accent-ink"
          data-testid="editSession.clearStarted"
          @click="history.draft.startedOn = ''"
        >
          {{ t('editSession.clearStarted') }}
        </button>
      </div>

      <template v-if="outcome === 'finished'">
        <!-- Her own page count for this read (issue #60), under the days it ran: it belongs with what the
             read was, not with its Rating. The edition's own count is the shared Book's and is never
             written; a count equal to it is stored as none, which the database does. -->
        <div class="mt-lg">
          <UiField
            :id="pageCountId"
            :model-value="pageCountText"
            type="number"
            inputmode="numeric"
            min="1"
            max="99999"
            autocomplete="off"
            :label="t('editSession.pageCount')"
            :hint="pageCountHint"
            :error="pageCountError"
            error-testid="editSession.pageCountError"
            :disabled="history.editBusy"
            class="figures"
            data-testid="editSession.pageCount"
            @update:model-value="typedPageCount"
          />
        </div>

        <UiRatingInput
          v-model="history.draft.rating"
          class="mt-md"
          :disabled="history.editBusy"
          testid="editSession.rating"
        />

        <div class="mt-lg">
          <UiTextArea
            :id="reviewId"
            v-model="history.draft.review"
            :label="t('editSession.review')"
            :hint="t('editSession.optional')"
            :placeholder="t('editSession.reviewPlaceholder')"
            :maxlength="REVIEW_MAX_LENGTH"
            :disabled="history.editBusy"
            data-testid="editSession.review"
          >
            <template #footer>
              <BookSpoilerSwitch
                v-model="history.draft.reviewSpoilers"
                :disabled="history.editBusy"
                testid="editSession.spoilers"
              />
            </template>
          </UiTextArea>
        </div>
      </template>

      <div
        v-else-if="outcome === 'abandoned'"
        class="mt-lg"
      >
        <UiTextArea
          :id="reasonId"
          v-model="history.draft.abandonReason"
          :label="t('editSession.reason')"
          :hint="t('editSession.optional')"
          :placeholder="t('editSession.reasonPlaceholder')"
          :maxlength="ABANDON_REASON_MAX_LENGTH"
          :disabled="history.editBusy"
          data-testid="editSession.reason"
        />
      </div>

      <p
        v-if="history.editError"
        class="mt-ms px-xs text-caption text-error"
        role="alert"
        data-testid="editSession.error"
      >
        {{ t(`library.error.${history.editError}`) }}
      </p>
      <!-- The read was saved and her page count was not (a refusal, or no connection to queue it): said plainly,
           because the dates, the Rating and the review are kept and only the count is not. -->
      <p
        v-else-if="history.totalFailed"
        class="mt-ms px-xs text-caption text-error"
        role="alert"
        data-testid="editSession.totalError"
      >
        {{ t('editSession.pageCountFailed') }}
      </p>

      <div class="mt-lg">
        <UiButton
          block
          :disabled="history.editBusy"
          :aria-busy="history.editBusy"
          data-testid="editSession.submit"
          @click="save()"
        >
          <UiIcon
            name="check"
            :size="18"
            bold
          />{{ label }}
        </UiButton>
      </div>
      <div class="mt-sm mb-sm">
        <UiButton
          block
          tone="danger"
          :disabled="history.editBusy"
          :offline="!online"
          data-testid="editSession.delete"
          @click="history.askDelete()"
        >
          {{ t('editSession.delete') }}
        </UiButton>
      </div>
    </template>
  </UiSheet>

  <UiConfirm
    v-model:open="confirming"
    :title="t('deleteSession.title')"
    :text="deleteText"
    :action="history.deleteBusy ? t('deleteSession.busy') : t('deleteSession.action')"
    :busy="history.deleteBusy"
    :offline="!online"
    :error="history.deleteError ? t(`library.error.${history.deleteError}`) : null"
    testid="deleteSession"
    @confirm="history.confirmDelete()"
  />
</template>
