<script setup lang="ts">
// The Book detail sheet (docs/plans/book-detail-sheet-implementation.md, N1
// host; Address, Back and focus): plain full-height `UiSheet` host for the
// shared `BookDetailBody`, mounted lazily by the shell controller
// (composables/useBookDetail.ts, layouts/tabs.vue). N1 has no Cover light,
// compact observer, 3D flight or nested reader extraction (V1/M2/L1).
//
// Props `request: BookOpen` and `open: boolean`; emits `update:open(false)`,
// `afterLeave` and `replaceKey(key)`. The sheet owns the base `UiSheet`
// presentation (standard fixed header, close ✕, `+` Add to collection and `⋯`
// Options from the body's exposed commands), the layer address
// (`layerHref=request.href`, validated by the base history owner), and keeps the
// request/body until the sheet has fully left. It mounts closed and opens after
// mount (`useOpenOnMount`), so the lazy component never misses the layer/focus
// watchers. The body is keyed by the request id: an edition change replaces the
// address of the same request without remounting the body; a different Book
// gets a fresh request and body.
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { BookDetailHost } from '~/composables/useBookDetailContent'
import { useOpenOnMount } from '~/composables/useOpenOnMount'
import type { BookOpen } from '~/utils/bookSheet'

const props = defineProps<{
  request: BookOpen
  open: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  afterLeave: []
  replaceKey: [key: string]
}>()

const { t } = useI18n()

/** The request the body shows; kept through the leave, cleared only when the host unmounts after afterLeave. */
const current = shallowRef<BookOpen>(props.request)
const title = ref<string | null>(null)
let shownId = props.request.id
watch(
  () => props.request,
  (next) => {
    current.value = next
    if (next.id !== shownId) {
      shownId = next.id
      title.value = null
    }
  },
  { flush: 'sync' },
)

const sheetOpen = useOpenOnMount(
  () => props.open,
  () => emit('update:open', false),
)

// A lazy sheet that mounts already closing (closed before its first tick) has no leave transition to end.
let everOpened = props.open
watch(
  () => props.open,
  (value) => {
    if (value) everOpened = true
  },
)
onMounted(async () => {
  await nextTick()
  if (!everOpened) emit('afterLeave')
})

const body = useTemplateRef<BookDetailHost>('body')
const bodyEl = ref<HTMLElement | null>(null)
const depth = useModalDepth()
const ownDepth = ref(depth.value + 1)
/** A layer above this Book host (a child sheet, confirm or reader) still shown: edition change waits only for these. */
const layersAbove = computed(() => depth.value > ownDepth.value)

function onReady(elements: { body: HTMLElement }) {
  bodyEl.value = elements.body
  ownDepth.value = depth.value
}

function close() {
  emit('update:open', false)
}

function onReplaceKey(key: string) {
  emit('replaceKey', key)
}

function onAfterLeave() {
  bodyEl.value = null
  emit('afterLeave')
}
</script>

<template>
  <UiSheet
    v-model:open="sheetOpen"
    testid="book.sheet"
    :title="title ?? ''"
    header-mode="fixed"
    size="full"
    :layer-href="current.href"
    @ready="onReady"
    @after-leave="onAfterLeave"
  >
    <template #actions>
      <UiRoundButton
        v-if="body?.collectionsAvailable"
        icon="plus"
        :label="t('collections.addTo')"
        data-testid="book.sheet.addToCollection"
        @click="body?.openCollections()"
      />
      <UiRoundButton
        v-if="body?.hasBook"
        icon="more"
        :label="t('book.options')"
        data-testid="book.options"
        @click="body?.openOptions()"
      />
    </template>
    <div v-if="current" class="relative">
      <BookDetailBody
        ref="body"
        :key="current.id"
        :page-key="current.key"
        :with-member="current.withMember ?? null"
        frame="sheet"
        :scroll-root="bodyEl"
        :layers-above="layersAbove"
        @replace-key="onReplaceKey"
        @removed="close"
        @title-change="title = $event"
      />
    </div>
  </UiSheet>
</template>
