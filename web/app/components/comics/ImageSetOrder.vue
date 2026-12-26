<script setup lang="ts">
// Isolated loose-image order preview/correction component (F2). No Book/store/locales/backend or
// file writes: every label comes from `words` (English defaults + I2 locale-key constants in
// imageSetOrder.ts); the ordered model is emitted to the parent.
import { computed, nextTick, ref, watch } from 'vue'
import {
  formatImageSetOrderWords,
  handleImageSetOrderKey,
  moveImageSetOrderItem,
  naturalImageSetOrder,
  normalizeImageSetOrder,
  resolveImageSetOrderNotice,
  resolveImageSetOrderWords,
  reverseImageSetOrder,
  toImageSetOrderModel,
  type ImageSetOrderItem,
  type ImageSetOrderModel,
  type ImageSetOrderNotice,
  type ImageSetOrderWords,
} from './imageSetOrder'

const props = withDefaults(
  defineProps<{
    modelValue: readonly ImageSetOrderItem[]
    words?: Partial<ImageSetOrderWords>
    notice?: ImageSetOrderNotice | null
    disabled?: boolean
    /** Initial preview order; natural by default (adapter default). */
    defaultOrder?: 'natural' | 'incoming'
  }>(),
  {
    notice: null,
    disabled: false,
    defaultOrder: 'natural',
  },
)

const emit = defineEmits<{
  'update:modelValue': [items: readonly ImageSetOrderItem[]]
  ordered: [model: ImageSetOrderModel]
}>()

const rootRef = ref<HTMLElement | null>(null)
const orderedItems = ref<ImageSetOrderItem[]>(normalizeImageSetOrder(props.modelValue, props.defaultOrder))
const announcement = ref('')

const words = computed(() => resolveImageSetOrderWords(props.words))
const noticeText = computed(() => resolveImageSetOrderNotice(props.notice, words.value))
const noticeTone = computed(() => props.notice?.tone ?? 'error')
const countText = computed(() =>
  formatImageSetOrderWords(words.value.count, { count: orderedItems.value.length }),
)

function sameOrder(left: readonly ImageSetOrderItem[], right: readonly ImageSetOrderItem[]): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) {
    if (left[index]!.handle !== right[index]!.handle) return false
  }
  return true
}

watch(
  () => props.modelValue,
  (next) => {
    const current = orderedItems.value
    if (sameOrder(next, current)) {
      const byHandle = new Map(next.map((item) => [item.handle, item]))
      orderedItems.value = current
        .map((item) => byHandle.get(item.handle))
        .filter((item): item is ImageSetOrderItem => Boolean(item))
        .map((item) => ({ ...item }))
      return
    }
    // A new file selection resets to the preview default; an external same-set reorder is honored.
    const nextHandles = new Set(next.map((item) => item.handle))
    const sameSet =
      current.length === next.length && current.every((item) => nextHandles.has(item.handle))
    orderedItems.value = sameSet
      ? next.map((item) => ({ ...item }))
      : normalizeImageSetOrder(next, props.defaultOrder)
  },
  { deep: true },
)

function emitOrder(): void {
  const items = orderedItems.value.map((item) => ({ ...item }))
  emit('update:modelValue', items)
  emit('ordered', toImageSetOrderModel(items))
}

function focusMoveButton(handle: string, direction: 'up' | 'down'): void {
  const root = rootRef.value
  if (!root) return
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-move]'))
  const find = (wanted: 'up' | 'down') =>
    buttons.find(
      (button) =>
        button.dataset.imageSetHandle === handle && button.dataset.move === wanted,
    )
  const preferred = find(direction)
  const fallback = find(direction === 'up' ? 'down' : 'up')
  const target = preferred && !preferred.disabled ? preferred : fallback && !fallback.disabled ? fallback : preferred
  if (target && !target.disabled) target.focus()
}

function applyMove(handle: string, delta: number, direction: 'up' | 'down'): void {
  if (props.disabled) return
  const before = orderedItems.value.findIndex((item) => item.handle === handle)
  const next = moveImageSetOrderItem(orderedItems.value, handle, delta)
  const changed = next !== orderedItems.value
  if (changed) {
    orderedItems.value = next
    const after = next.findIndex((item) => item.handle === handle)
    announcement.value = formatImageSetOrderWords(words.value.announce, {
      page: before + 1,
      position: after + 1,
      count: next.length,
    })
    emitOrder()
  }
  void nextTick(() => focusMoveButton(handle, direction))
}

function applyNatural(): void {
  if (props.disabled || orderedItems.value.length < 2) return
  orderedItems.value = naturalImageSetOrder(orderedItems.value)
  announcement.value = words.value.natural
  emitOrder()
}

function applyReverse(): void {
  if (props.disabled || orderedItems.value.length < 2) return
  orderedItems.value = reverseImageSetOrder(orderedItems.value)
  announcement.value = words.value.reverse
  emitOrder()
}

function onKeydown(event: KeyboardEvent): void {
  if (props.disabled) return
  const target = event.target as HTMLElement | null
  const row = target?.closest?.('li[data-handle]') as HTMLElement | null
  const handle = row?.getAttribute('data-handle') ?? null
  const result = handleImageSetOrderKey(
    {
      key: event.key,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      target: target ? { tagName: target.tagName, isContentEditable: target.isContentEditable } : null,
    },
    orderedItems.value,
    handle,
  )
  if (!result) return
  event.preventDefault()
  const before = orderedItems.value.findIndex((item) => item.handle === result.focusHandle)
  if (result.moved) {
    orderedItems.value = result.items
    const after = result.items.findIndex((item) => item.handle === result.focusHandle)
    announcement.value = formatImageSetOrderWords(words.value.announce, {
      page: before + 1,
      position: after + 1,
      count: result.items.length,
    })
    emitOrder()
  }
  void nextTick(() => focusMoveButton(result.focusHandle, result.focusMove))
}
</script>

<template>
  <section
    ref="rootRef"
    class="image-set-order"
    role="region"
    :aria-label="words.label"
    :aria-busy="disabled ? 'true' : undefined"
    data-testid="image-set-order"
  >
    <header class="image-set-order__header">
      <h2 class="image-set-order__title">{{ words.label }}</h2>
      <p class="image-set-order__hint">{{ words.hint }}</p>
      <div class="image-set-order__toolbar" role="group" :aria-label="words.label">
        <button
          type="button"
          class="image-set-order__control"
          data-action="natural"
          data-testid="order.natural"
          :disabled="disabled || orderedItems.length < 2"
          @click="applyNatural"
        >
          {{ words.natural }}
        </button>
        <button
          type="button"
          class="image-set-order__control"
          data-action="reverse"
          data-testid="order.reverse"
          :disabled="disabled || orderedItems.length < 2"
          @click="applyReverse"
        >
          {{ words.reverse }}
        </button>
        <span class="image-set-order__count" data-testid="order-count">{{ countText }}</span>
      </div>
    </header>

    <p
      v-if="notice && noticeText"
      class="image-set-order__notice"
      :data-tone="noticeTone"
      role="alert"
      data-testid="order-notice"
    >
      {{ noticeText }}
    </p>

    <ol v-if="orderedItems.length" class="image-set-order__list" @keydown="onKeydown">
      <li
        v-for="(item, index) in orderedItems"
        :key="item.handle"
        class="image-set-order__item"
        :data-handle="item.handle"
      >
        <span class="image-set-order__position" aria-hidden="true">{{ index + 1 }}</span>
        <span class="image-set-order__thumb">
          <img
            v-if="item.thumbnailUrl"
            :src="item.thumbnailUrl"
            :alt="item.name"
            class="image-set-order__image"
            loading="lazy"
            draggable="false"
          />
          <span v-else class="image-set-order__placeholder" aria-hidden="true">{{ index + 1 }}</span>
        </span>
        <span class="image-set-order__meta">
          <span class="image-set-order__name">{{ item.name }}</span>
          <span v-if="item.width && item.height" class="image-set-order__dimensions">
            {{ item.width }} × {{ item.height }}
          </span>
        </span>
        <span class="image-set-order__actions">
          <button
            type="button"
            class="image-set-order__move"
            data-move="up"
            data-testid="order.moveUp"
            :data-image-set-handle="item.handle"
            :aria-label="formatImageSetOrderWords(words.moveUp, { page: index + 1 })"
            :disabled="disabled || index === 0"
            @click="applyMove(item.handle, -1, 'up')"
          >
            <span aria-hidden="true">↑</span>
          </button>
          <button
            type="button"
            class="image-set-order__move"
            data-move="down"
            data-testid="order.moveDown"
            :data-image-set-handle="item.handle"
            :aria-label="formatImageSetOrderWords(words.moveDown, { page: index + 1 })"
            :disabled="disabled || index === orderedItems.length - 1"
            @click="applyMove(item.handle, 1, 'down')"
          >
            <span aria-hidden="true">↓</span>
          </button>
        </span>
      </li>
    </ol>
    <p v-else class="image-set-order__empty" data-testid="order-empty">{{ words.empty }}</p>

    <p class="image-set-order__keyboard-hint">{{ words.keyboardHint }}</p>
    <p class="sr-only" role="status" aria-live="polite" data-testid="order-status">{{ announcement }}</p>
  </section>
</template>

<style scoped>
.image-set-order {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 0.875rem;
  border: 1px solid var(--color-border, #d4d4d8);
  border-radius: 0.5rem;
  background: var(--color-surface, #ffffff);
  color: var(--color-text, #18181b);
  font: inherit;
  max-width: 100%;
  box-sizing: border-box;
}
.image-set-order__header {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
.image-set-order__title {
  margin: 0;
  font-size: 1rem;
  line-height: 1.3;
}
.image-set-order__hint,
.image-set-order__keyboard-hint,
.image-set-order__count,
.image-set-order__dimensions {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.4;
  opacity: 0.78;
}
.image-set-order__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
.image-set-order__control,
.image-set-order__move {
  min-width: 44px;
  min-height: 44px;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-border, #d4d4d8);
  border-radius: 0.375rem;
  background: var(--color-control, #f4f4f5);
  color: inherit;
  font: inherit;
  cursor: pointer;
  touch-action: manipulation;
}
.image-set-order__control:disabled,
.image-set-order__move:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.image-set-order__control:focus-visible,
.image-set-order__move:focus-visible {
  outline: 2px solid var(--color-focus, #2563eb);
  outline-offset: 2px;
}
.image-set-order__notice {
  margin: 0;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-danger-border, #dc2626);
  border-radius: 0.375rem;
  background: var(--color-danger-bg, #fef2f2);
  color: var(--color-danger-text, #991b1b);
  font-size: 0.875rem;
  line-height: 1.45;
}
.image-set-order__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-height: min(60vh, 480px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.image-set-order__item {
  display: grid;
  grid-template-columns: 1.75rem 48px minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  padding: 0.375rem;
  border: 1px solid var(--color-border, #e4e4e7);
  border-radius: 0.375rem;
  background: var(--color-item, #fafafa);
}
.image-set-order__position {
  text-align: center;
  font-variant-numeric: tabular-nums;
  font-size: 0.8125rem;
  opacity: 0.75;
}
.image-set-order__thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  overflow: hidden;
  border-radius: 0.25rem;
  background: var(--color-thumb, #e4e4e7);
}
.image-set-order__image {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  user-select: none;
  -webkit-user-drag: none;
  filter: none;
}
.image-set-order__placeholder {
  font-size: 0.8125rem;
  opacity: 0.7;
}
.image-set-order__meta {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}
.image-set-order__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  line-height: 1.35;
}
.image-set-order__actions {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.image-set-order__move {
  padding: 0;
  font-size: 1rem;
}
.image-set-order__empty {
  margin: 0;
  padding: 0.75rem;
  text-align: center;
  opacity: 0.75;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media (max-width: 560px) {
  .image-set-order {
    padding: 0.625rem;
  }
  .image-set-order__item {
    grid-template-columns: 1.25rem 44px minmax(0, 1fr) auto;
    gap: 0.375rem;
  }
  .image-set-order__thumb {
    width: 44px;
    height: 44px;
  }
  .image-set-order__actions {
    flex-direction: column;
  }
}
@media (prefers-reduced-motion: reduce) {
  .image-set-order *,
  .image-set-order *::before,
  .image-set-order *::after {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}
</style>
