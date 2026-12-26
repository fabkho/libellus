<script setup lang="ts">
// Explicit order preview for a picked loose-image volume (manga V1, I2). Reuses F2's
// isolated order component with localized words/notices; the Book's picker decides when
// to open it (store `pendingImageSet`), and nothing is stored until the member confirms.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useEbooksStore } from '~/stores/ebooks'
import ImageSetOrder from '../comics/ImageSetOrder.vue'
import {
  IMAGE_SET_ORDER_MESSAGE_KEYS,
  naturalImageSetOrder,
  resolveImageSetOrderWords,
  type ImageSetOrderItem,
  type ImageSetOrderNotice,
} from '../comics/imageSetOrder'

const { t } = useI18n()
const ebooks = useEbooksStore()

const model = ref<ImageSetOrderItem[]>([])

const open = computed({
  get: () => ebooks.pendingImageSet !== null,
  set: (value: boolean) => {
    if (!value) ebooks.cancelImageSet()
  },
})

watch(
  () => ebooks.pendingImageSet,
  (pending) => {
    if (!pending) {
      model.value = []
      return
    }
    const items: ImageSetOrderItem[] = pending.items.map((item) => ({
      handle: item.handle,
      name: item.name,
      ...(item.thumbnailUrl ? { thumbnailUrl: item.thumbnailUrl } : {}),
    }))
    // The preview starts in natural order (F2's default); keep the model in the same order so
    // confirming without a correction stores exactly what is shown.
    model.value = naturalImageSetOrder(items)
  },
  { immediate: true },
)

const errorKeys = [
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorEmpty,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorDuplicate,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnsafeName,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnsupported,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorCorrupt,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorTooLarge,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorStripTooLarge,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorTooMany,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorTotalTooLarge,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorUnavailable,
  IMAGE_SET_ORDER_MESSAGE_KEYS.errorCanceled,
] as const

const words = computed(() => {
  const errors: Record<string, string> = {}
  for (const key of errorKeys) errors[key] = t(key)
  return resolveImageSetOrderWords({
    label: t('comics.imageSet.label'),
    hint: t('comics.imageSet.hint'),
    keyboardHint: t('comics.imageSet.keyboardHint'),
    natural: t('comics.imageSet.natural'),
    reverse: t('comics.imageSet.reverse'),
    moveUp: t('comics.imageSet.moveUp', { page: '{page}' }),
    moveDown: t('comics.imageSet.moveDown', { page: '{page}' }),
    count: t('comics.imageSet.count', { count: '{count}' }),
    empty: t('comics.imageSet.empty'),
    announce: t('comics.imageSet.announce', { page: '{page}', position: '{position}', count: '{count}' }),
    errors,
  })
})

const busy = computed(() => Boolean(ebooks.pendingImageSet?.busy))
const canConfirm = computed(() => model.value.length > 0 && !busy.value)

const notice = computed<ImageSetOrderNotice | null>(() => {
  const pendingNotice = ebooks.pendingImageSet?.notice
  if (!pendingNotice) return null
  return { key: pendingNotice.key, text: t(pendingNotice.key), tone: pendingNotice.tone ?? 'error' }
})

async function confirm(): Promise<void> {
  if (!canConfirm.value) return
  await ebooks.confirmImageSet(model.value.map((item) => item.handle))
}

function cancel(): void {
  ebooks.cancelImageSet()
}

onBeforeUnmount(() => {
  if (ebooks.pendingImageSet) ebooks.cancelImageSet()
})
</script>

<template>
  <UiSheet v-model:open="open" :title="t('comics.imageSet.title')" testid="comicImageSet">
    <div class="flex flex-col gap-md px-xs pt-xs pb-lg">
      <ImageSetOrder
        v-model="model"
        :words="words"
        :notice="notice"
        :disabled="busy"
        default-order="natural"
      />
      <div class="flex flex-col gap-sm">
        <UiButton tone="secondary" block :disabled="!canConfirm" data-testid="comicImageSet.confirm" @click="confirm">
          {{ busy ? t('comics.imageSet.busy') : t('comics.imageSet.confirm') }}
        </UiButton>
        <UiButton tone="quiet" block :disabled="busy" data-testid="comicImageSet.dismiss" @click="cancel">
          {{ t('comics.imageSet.cancel') }}
        </UiButton>
      </div>
    </div>
  </UiSheet>
</template>
