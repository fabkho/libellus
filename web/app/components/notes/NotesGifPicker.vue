<script setup lang="ts">
import type { GifItem, GifSearch } from '#layers/ui/app/utils/chat/gif'
import { fillWords } from '#layers/ui/app/utils/chat/words'
import { useNotesGifSearch, type NotesGifFeed } from '~/composables/useNotesGifSearch'
import { syncNotesGifLayer } from '~/utils/notesGifLayer'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  dock: HTMLElement | null
  search: GifSearch
  feeds: Record<NotesGifFeed, string>
  placeholder: string
  hint: string
  closeLabel: string
}>()
const emit = defineEmits<{ pick: [gif: GifItem] }>()
const uiText = useUiText()
const words = computed(() => uiText.value.chat.gifPicker)
const { query, chosen, choose, items, next, status, error, loadMore, retry } = useNotesGifSearch(open, props.search)
const topic = computed(() => chosen.value ? props.feeds[chosen.value] : query.value.trim())
const busy = computed(() => status.value === 'loading' || status.value === 'paging')
const panel = useTemplateRef('panel')
const layer = useTemplateRef('layer')
const results = useTemplateRef('results')
const scrollable = useScrollable(results)
const close = () => { open.value = false }
function onWindowKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || !open.value) return
  event.preventDefault()
  close()
}
watch(open, (active, _, onCleanup) => {
  if (!import.meta.client || !active) return
  window.addEventListener('keydown', onWindowKeydown)
  onCleanup(() => window.removeEventListener('keydown', onWindowKeydown))
}, { immediate: true })
// The leaving Transition node is not patched by Vue, so make it inert synchronously, before the fade starts.
watch(open, active => syncNotesGifLayer(layer.value, active), { flush: 'sync' })
const { afterLeave } = useModalLayer(open, { elements: () => [layer.value], initialFocus: () => panel.value, close })
const { handlers, dragStyle } = useSwipeDown(close)
const { room, shown } = useKeyboardViewport(() => open.value, { pin: true })

// A quote or several lines of draft can make the capsule taller. Reserve its actual height, not a second
// estimate of the composer's layout. The thread and this layer share the same keyboard reading.
const dockHeight = shallowRef(0)
watch([open, () => props.dock], ([active, dock], _, onCleanup) => {
  if (!active || !dock) return
  const measure = () => { dockHeight.value = dock.offsetHeight }
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(dock)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

watch(status, (state) => {
  if (state === 'loading') results.value?.scrollTo({ top: 0 })
})

// Retry and Load more can disappear under the finger when a request settles. If that drops focus to the page body, keep it in the
// results region so Escape still reaches the picker (the layer's own keydown only sees keys that start inside it).
watch([error, next], async () => {
  await nextTick()
  if (!import.meta.client || !open.value) return
  if (document.activeElement === document.body) results.value?.focus({ preventScroll: true })
}, { flush: 'post' })
</script>

<template>
  <Teleport to="body">
    <Transition
      name="palette"
      @after-leave="afterLeave"
    >
      <!-- The clear backdrop leaves the rail visible. Tapping the lit chip again dismisses the modal. -->
      <div
        v-if="open"
        ref="layer"
        class="fixed inset-0 z-50"
        :inert="!open"
        @keydown.esc.stop.prevent="close"
      >
        <div
          class="absolute inset-0 touch-none"
          aria-hidden="true"
          data-testid="notesThread.gif.gifPicker.scrim"
          @click="close"
        />
        <div
          class="placement screen-bottom pointer-events-none fixed inset-x-0 flex items-end justify-center"
          :data-keyboard="shown || undefined"
          :style="{ '--dock': `${dockHeight}px`, '--room': room ? `${room}px` : '100dvh' }"
        >
          <section
            ref="panel"
            :inert="!open"
            role="dialog"
            aria-modal="true"
            :aria-label="words.title"
            tabindex="-1"
            class="panel pointer-events-auto flex w-full max-w-(--size-max-content) flex-col rounded-xl bg-surface-sheet px-ms pt-xs pb-ms text-ink shadow-palette outline-none edge"
            data-testid="notesThread.gif.gifPicker"
            :style="dragStyle"
            v-on="handlers"
          >
            <div class="topics-row flex shrink-0 flex-wrap items-center gap-x-sm gap-y-xs py-xs">
              <NotesGifFeeds
                :labels="feeds"
                :chosen="chosen"
                @choose="choose"
              />
              <div class="ml-auto flex min-w-0 items-center gap-sm">
                <i18n-t
                  keypath="notes.gif.attribution"
                  tag="span"
                  scope="global"
                  class="attribution text-meta text-ink-muted"
                  data-testid="notesThread.gif.gifAttribution"
                >
                  <template #brand>
                    <strong class="brand">KLIPY</strong>
                  </template>
                </i18n-t>
                <button
                  type="button"
                  class="close grid size-(--size-touch) shrink-0 place-items-center rounded-pill text-ink-muted"
                  :aria-label="closeLabel"
                  data-testid="notesThread.gif.gifPicker.close"
                  @click="close"
                >
                  <span class="grid place-items-center rounded-pill bg-fill"><UiIcon
                    name="close"
                    :size="20"
                  /></span>
                </button>
              </div>
            </div>

            <p
              class="sr-only"
              role="status"
              data-testid="notesThread.gif.gifHeading"
            >
              {{ busy ? words.loading : status === 'ready' && items.length ? fillWords(words.results, { q: topic }) : '' }}
            </p>
            <div
              ref="results"
              class="results scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-md"
              :class="{ fades: scrollable && items.length && !error }"
              :tabindex="scrollable ? 0 : -1"
              role="region"
              :aria-label="fillWords(words.results, { q: topic })"
              :aria-busy="busy"
              :data-status="status"
              data-testid="notesThread.gif.gifResults"
            >
              <div
                v-if="status === 'loading' && !items.length"
                class="grid grid-cols-3 gap-xs"
                aria-hidden="true"
              >
                <UiSkeleton
                  v-for="n in 9"
                  :key="n"
                  :wave="n / 12"
                  class="tile rounded-sm"
                />
              </div>
              <p
                v-else-if="status === 'ready' && !items.length"
                class="py-md text-center text-body text-ink-muted"
                role="status"
                data-testid="notesThread.gif.gifNone"
              >
                {{ fillWords(words.none, { q: topic }) }}
              </p>
              <div
                v-else-if="items.length"
                class="grid grid-cols-3 gap-xs"
                :class="status === 'loading' && 'opacity-50'"
                :inert="status === 'loading'"
              >
                <button
                  v-for="(gif, i) in items"
                  :key="`${gif.id}:${i}`"
                  type="button"
                  class="tile relative w-full overflow-hidden rounded-sm bg-fill focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  :aria-label="gif.title ? fillWords(words.pickTitled, { title: gif.title }) : fillWords(words.pick, { n: i + 1 })"
                  :data-gif-id="gif.id"
                  data-testid="notesThread.gif.gif"
                  @click="emit('pick', gif)"
                >
                  <img
                    :src="gif.preview"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    class="absolute inset-0 size-full object-cover"
                  >
                </button>
              </div>
              <div
                v-if="error"
                class="flex flex-col items-center gap-xs py-sm"
              >
                <p
                  class="rounded-md bg-error-soft px-md py-sm text-center text-caption"
                  role="alert"
                  data-testid="notesThread.gif.gifError"
                >
                  {{ error }}
                </p>
                <UiButton
                  tone="secondary"
                  size="md"
                  data-testid="notesThread.gif.gifRetry"
                  @click="retry"
                >
                  {{ words.retry }}
                </UiButton>
              </div>
              <div
                v-else-if="next !== null"
                class="flex justify-center py-sm"
              >
                <UiButton
                  tone="plain"
                  size="md"
                  :disabled="busy"
                  data-testid="notesThread.gif.gifMore"
                  @click="loadMore"
                >
                  {{ busy ? words.loading : words.more }}
                </UiButton>
              </div>
            </div>

            <p
              class="hint grid min-h-(--spacing-xl) shrink-0 place-items-center text-center font-mono text-eyebrow font-medium tracking-widest text-ink-muted uppercase"
              data-testid="notesThread.gif.gifHint"
            >
              {{ hint }}
            </p>
            <label class="flex min-h-(--size-touch) shrink-0 items-center gap-sm rounded-pill bg-fill px-inset text-ink-muted focus-within:outline-2 focus-within:outline-accent">
              <UiIcon
                name="search"
                :size="19"
              />
              <input
                v-model="query"
                type="search"
                autocomplete="off"
                enterkeyhint="search"
                class="min-h-(--size-touch) w-full min-w-0 text-body-large text-ink outline-none placeholder:text-ink-faint"
                :placeholder="placeholder"
                :aria-label="placeholder"
                data-testid="notesThread.gif.gifSearch"
              >
            </label>
          </section>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.placement {
  height: var(--room);
  margin-bottom: var(--keyboard-inset, 0px);
  padding-inline: calc(var(--safe-area-left) + var(--spacing-ms)) calc(var(--safe-area-right) + var(--spacing-ms));
  /* On short screens give up the space above the palette first, then overlap the dock only as a last resort. */
  padding-top: calc(var(--bar-top) + var(--spacing-sm));
  padding-bottom: clamp(0px, calc(var(--room) - 12rem - var(--bar-top) - var(--spacing-sm)), calc(var(--dock) + var(--float-bottom) + var(--spacing-ms)));
}
.placement[data-keyboard]:has(input[type='search']:focus) {
  --float-bottom: var(--spacing-sm);
}
.panel {
  container-type: size;
  height: min(25.5625rem, 100%);
  transition: transform var(--duration-sheet) var(--ease-sheet);
}
.topics-row {
  margin-right: calc(var(--spacing-bar) / -2);
}
.close > span {
  width: calc(var(--size-touch) - var(--spacing-bar));
  aspect-ratio: 1;
}
.tile {
  aspect-ratio: 1.17;
  min-height: var(--size-touch);
}
.results.fades:not(:focus-within) {
  mask-image: linear-gradient(var(--color-ink) 86%, transparent);
}
.results.fades::after {
  content: '';
  display: block;
  height: 14%;
}
.attribution .brand {
  font-weight: var(--font-weight-semibold);
  letter-spacing: 0.04em;
}
@container (width < 20rem) {
  .attribution { font-size: var(--text-eyebrow); }
}
@container (height < 19rem) {
  .hint { display: none; }
  .results { margin-bottom: var(--spacing-sm); }
}
.palette-enter-active {
  transition: opacity var(--duration-standard) var(--ease-standard);
}
.palette-leave-active {
  transition: opacity var(--duration-exit) var(--ease-exit);
  pointer-events: none;
}
.palette-leave-active .panel {
  pointer-events: none;
}
.palette-enter-from,
.palette-leave-to {
  opacity: 0;
}
</style>
