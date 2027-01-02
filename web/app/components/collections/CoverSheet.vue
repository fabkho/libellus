<script setup lang="ts">
// A Collection's custom cover (M5): the sheet previews the custom image or mosaic, offers Choose /
// Replace and Remove, and crops a picked picture to 2:3. Save encodes 512×768 on the device and
// uploads through the cover store (which patches the Collections list/page); online only.
import type { Book } from '~/data/books'
import {
  CollectionCoverInputError,
  encodeCollectionCover,
  type CollectionCoverErrorCode,
  type CollectionCoverInputErrorCode,
  type CoverRect,
} from '~/data/collectionCover'
import { canvasCoverRaster, loadCoverPicture } from '~/utils/collectionCoverRaster'
import { useCollectionCoverStore } from '~/stores/collectionCover'
import CollectionsCoverCrop from '~/components/collections/CoverCrop.vue'
import CollectionsFace from '~/components/collections/Face.vue'

const props = defineProps<{
  collectionId: string
  coverPath: string | null
  covers: readonly Book[]
}>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const coverStore = useCollectionCoverStore()
const online = useOnline()

const mode = ref<'menu' | 'crop'>('menu')
const problem = ref<CollectionCoverInputErrorCode | null>(null)
const actionError = ref<CollectionCoverErrorCode | null>(null)
/** For screen readers, once: saved or removed. */
const status = ref('')
const picker = useTemplateRef<HTMLInputElement>('picker')
const crop = useTemplateRef<{ rect: () => CoverRect | null }>('crop')
const picture = shallowRef<HTMLImageElement | null>(null)
const loading = ref(false)
const working = ref(false)
let picked = 0

const state = computed(() => coverStore.stateOf(props.collectionId))
const hasCover = computed(() => Boolean(props.coverPath))
const boundedCovers = computed(() => props.covers.slice(0, 4))
const busy = computed(() => working.value || loading.value || state.value.saving)
const error = computed(() => {
  if (problem.value) return t(`collectionCover.error.${problem.value}`)
  if (actionError.value) return t(`collectionCover.error.${actionError.value}`)
  return null
})
const sheetAction = computed(() => (mode.value === 'crop' ? (!online.value ? t('common.offline') : busy.value ? t('collectionCover.saving') : t('collectionCover.save')) : undefined))
const actionDisabled = computed(() => busy.value || !online.value || !picture.value)

function forgetPicture() {
  if (picture.value) URL.revokeObjectURL(picture.value.src)
  picture.value = null
}

function resetCrop() {
  picked += 1
  loading.value = false
  forgetPicture()
  mode.value = 'menu'
}

watch(open, (isOpen) => {
  if (isOpen) {
    resetCrop()
    problem.value = null
    actionError.value = null
    status.value = ''
    void coverStore.load(props.collectionId, props.coverPath)
  } else if (!working.value) {
    resetCrop()
  }
})
watch(
  () => props.coverPath,
  (path) => {
    if (open.value) void coverStore.load(props.collectionId, path)
  },
)
onBeforeUnmount(() => {
  picked += 1
  forgetPicture()
})

function pick() {
  if (busy.value || !online.value) return
  problem.value = null
  actionError.value = null
  picker.value?.click()
}

async function onPicked() {
  const input = picker.value
  const file = input?.files?.[0]
  // Cleared, so picking the same file again is a change too.
  if (input) input.value = ''
  if (!file) return
  problem.value = null
  actionError.value = null
  if (!online.value) {
    actionError.value = 'offline'
    return
  }
  const mine = ++picked
  loading.value = true
  try {
    const loaded = await loadCoverPicture(file)
    if (mine !== picked || !open.value) {
      URL.revokeObjectURL(loaded.src)
      return
    }
    forgetPicture()
    picture.value = loaded
    mode.value = 'crop'
  } catch (failure) {
    if (mine !== picked) return
    forgetPicture()
    mode.value = 'menu'
    problem.value = failure instanceof CollectionCoverInputError ? failure.reason : 'unreadable'
  } finally {
    if (mine === picked) loading.value = false
  }
}

async function save() {
  const placed = picture.value
  const rect = crop.value?.rect() ?? null
  if (!placed || !rect || busy.value || !online.value) return
  working.value = true
  problem.value = null
  actionError.value = null
  try {
    const file = await encodeCollectionCover(canvasCoverRaster(placed, rect))
    const failed = await coverStore.save(props.collectionId, file)
    if (failed) {
      actionError.value = failed
      return
    }
    status.value = t('collectionCover.saved')
    open.value = false
  } catch {
    actionError.value = 'unknown'
  } finally {
    working.value = false
    if (!open.value) resetCrop()
  }
}

async function remove() {
  if (busy.value || !online.value) return
  working.value = true
  problem.value = null
  actionError.value = null
  try {
    const failed = await coverStore.remove(props.collectionId)
    if (failed) {
      actionError.value = failed
      return
    }
    status.value = t('collectionCover.removed')
    open.value = false
  } finally {
    working.value = false
    if (!open.value) resetCrop()
  }
}
</script>

<template>
  <input
    ref="picker"
    type="file"
    accept="image/*"
    hidden
    :aria-label="t('collectionCover.file')"
    data-testid="cover.file"
    @change="onPicked"
  >
  <p
    class="sr-only"
    role="status"
    data-testid="coverSheet.status"
  >
    {{ status }}
  </p>

  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="mode === 'crop' ? t('collectionCover.cropTitle') : t('collectionCover.title')"
    testid="coverSheet"
    :action="sheetAction"
    :action-disabled="actionDisabled"
    @action="save"
  >
    <CollectionsCoverCrop
      v-if="mode === 'crop' && picture"
      ref="crop"
      :image="picture"
    />
    <template v-else>
      <div class="flex flex-col items-center gap-md pt-xs pb-sm text-center">
        <CollectionsFace
          :covers="boundedCovers"
          :url="state.url"
          size="mosaic"
          testid="coverSheet.preview"
        />
        <p class="text-footnote text-ink-faint">
          {{ t('collectionCover.info') }}
        </p>
        <div class="flex w-full flex-col gap-sm">
          <UiButton
            block
            :disabled="busy"
            :offline="!online"
            data-testid="coverSheet.choose"
            @click="pick"
          >
            {{ hasCover ? t('collectionCover.replace') : t('collectionCover.choose') }}
          </UiButton>
          <UiButton
            v-if="hasCover"
            block
            tone="danger"
            :disabled="busy"
            :offline="!online"
            data-testid="coverSheet.remove"
            @click="remove"
          >
            {{ working ? t('collectionCover.removing') : t('collectionCover.remove') }}
          </UiButton>
        </div>
      </div>
    </template>

    <p
      v-if="!online"
      class="mt-sm text-center text-footnote text-error"
      role="alert"
      data-testid="coverSheet.offline"
    >
      {{ t('collectionCover.offline') }}
    </p>
    <p
      v-if="error"
      class="mt-sm text-center text-footnote text-error"
      role="alert"
      data-testid="coverSheet.error"
    >
      {{ error }}
    </p>
  </UiSheet>
</template>
