<script setup lang="ts">
// Search over the PDF comic's text layers, in the e-reader's bottom palette
// language: a veiled page, the rounded palette at the thumb, a query row with
// clear and cancel, a lamp sweep while looking, and matches split around the
// current page (at/after it first, earlier ones under "From the beginning").
// The pure search work lives in ./search.ts; this shell only wires the UI.
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import type { DocumentOutlineItem, PageDocument } from '@libellus/reader-engine/types'
import { normalizeComicSearchQuery, orderComicHits, searchComicDocument, type ComicSearchHit } from './search'
import { formatComicWords, type ComicReaderWords } from './words'

const SEARCH_DEBOUNCE_MS = 180

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  source: PageDocument
  currentPage: number
  outline: readonly DocumentOutlineItem[]
  words: ComicReaderWords
}>()
const emit = defineEmits<{ go: [page: number] }>()

const input = useTemplateRef<HTMLInputElement>('input')

const query = ref('')
const hits = ref<ComicSearchHit[]>([])
const hasText = ref(true)
const searched = ref('')
const busy = ref(false)
const searching = ref(false)
const outdated = ref(false)
let run = 0
let timer: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | null = null

const currentQuery = computed(() => normalizeComicSearchQuery(query.value))
const state = computed<'idle' | 'searching' | 'results' | 'none' | 'noText'>(() => {
  if (hits.value.length) return 'results'
  if (currentQuery.value.length < 2) return 'idle'
  if (!searched.value || searched.value !== currentQuery.value) return busy.value || searching.value ? 'searching' : 'idle'
  if (searching.value) return 'searching'
  if (!hasText.value) return 'noText'
  return 'none'
})
const ordered = computed(() => orderComicHits(hits.value, props.currentPage))
const countText = computed(() => formatComicWords(props.words.searchCount, { count: hits.value.length }))

function abortActive() {
  if (controller) {
    controller.abort()
    controller = null
  }
}

function resetRun() {
  clearTimeout(timer)
  timer = undefined
  abortActive()
  run += 1
}

async function execute(text: string) {
  const id = ++run
  abortActive()
  const current = new AbortController()
  controller = current
  busy.value = true
  searching.value = true
  try {
    const result = await searchComicDocument(props.source, text, {
      signal: current.signal,
      outline: props.outline,
      currentPage: props.currentPage,
      onProgress: (progress) => {
        if (id !== run || current.signal.aborted) return
        hits.value = [...progress.hits]
        hasText.value = progress.hasText
        searched.value = text
        outdated.value = false
      },
    })
    if (id !== run || current.signal.aborted) return
    hits.value = [...result.hits]
    hasText.value = result.hasText
    searched.value = text
    outdated.value = false
  } catch {
    if (id !== run || current.signal.aborted) return
    hits.value = []
    hasText.value = false
    searched.value = text
    outdated.value = false
  } finally {
    if (id === run) {
      busy.value = false
      searching.value = false
      if (controller === current) controller = null
    }
  }
}

function runNow() {
  clearTimeout(timer)
  timer = undefined
  const text = currentQuery.value
  if (text.length < 2) return
  void execute(text)
}

watch(query, (value) => {
  if (!open.value) return
  resetRun()
  const text = normalizeComicSearchQuery(value)
  if (text.length < 2) {
    hits.value = []
    searched.value = ''
    hasText.value = true
    searching.value = false
    outdated.value = false
    busy.value = text.length === 1
    if (text.length === 1) {
      timer = setTimeout(() => {
        busy.value = false
      }, SEARCH_DEBOUNCE_MS)
    }
    return
  }
  busy.value = true
  if (hits.value.length || searched.value) outdated.value = true
  timer = setTimeout(() => void execute(text), SEARCH_DEBOUNCE_MS)
})

function close() {
  open.value = false
}

useBackDismiss(open, close)

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation()
  close()
}

function pick(hit: ComicSearchHit) {
  emit('go', hit.page)
  close()
}

function hitEyebrow(hit: ComicSearchHit): string {
  return hit.chapter || formatComicWords(props.words.pageLabel, { page: hit.page + 1 })
}

watch(open, async (isOpen) => {
  if (isOpen) {
    window.addEventListener('keydown', onWindowKeydown, true)
    await nextTick()
    if (!open.value) return
    input.value?.focus({ preventScroll: true })
  } else {
    window.removeEventListener('keydown', onWindowKeydown, true)
    resetRun()
    busy.value = false
    searching.value = false
    outdated.value = false
    input.value?.blur()
    query.value = ''
    hits.value = []
    hasText.value = true
    searched.value = ''
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  resetRun()
})
</script>

<template>
  <template v-if="open">
    <button
      type="button"
      :aria-label="words.searchClose"
      class="veil fixed inset-0 z-30 veil-tint"
      data-testid="comic.searchBackdrop"
      @click="close"
    />
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="words.searchPlaceholder"
      class="palette float-bottom fixed inset-x-ms z-40 mx-auto max-w-(--size-max-content)"
      data-testid="comic.searchPalette"
    >
      <div
        class="pointer-events-none absolute inset-0 rounded-xl shadow-palette"
        aria-hidden="true"
      />
      <div class="relative flex flex-col overflow-hidden rounded-xl">
        <div
          class="absolute inset-0 rounded-xl bg-surface-raised edge"
          aria-hidden="true"
        />
        <div class="relative flex flex-col justify-end">
          <div
            class="relative flex min-h-0 flex-col"
            aria-live="polite"
            data-testid="comic.search.results"
          >
            <p
              v-if="state === 'idle'"
              class="px-lg py-lg text-center text-caption text-ink-faint"
              data-testid="comic.search.idle"
            >
              {{ words.searchIdle }}
            </p>

            <ol
              v-if="state === 'results'"
              class="list flex flex-col-reverse overflow-y-auto overscroll-contain py-xs transition-opacity duration-(--duration-standard) ease-standard"
              :class="outdated && 'opacity-60'"
              :aria-busy="outdated"
              data-no-swipe
            >
              <li
                v-for="(hit, i) in ordered.ahead"
                :key="`a${i}${hit.page}${hit.match}`"
              >
                <button
                  type="button"
                  class="hit block w-full px-md py-ms text-left hover:bg-fill active:bg-fill-strong"
                  data-testid="comic.search.hit"
                  @click="pick(hit)"
                >
                  <span class="eyebrow block">{{ hitEyebrow(hit) }}</span>
                  <span class="excerpt book-title mt-xxs block text-subhead text-ink-muted">{{ hit.pre }}<mark>{{ hit.match }}</mark>{{ hit.post }}</span>
                </button>
              </li>
              <li
                v-if="ordered.behind.length"
                class="eyebrow flex items-center gap-sm px-md pt-sm pb-xs"
                aria-hidden="true"
              >
                <span class="h-(--stroke-hairline) flex-1 bg-hairline" />{{ words.searchFromStart }}<span class="h-(--stroke-hairline) flex-1 bg-hairline" />
              </li>
              <li
                v-for="(hit, i) in ordered.behind"
                :key="`b${i}${hit.page}${hit.match}`"
              >
                <button
                  type="button"
                  class="hit block w-full px-md py-ms text-left hover:bg-fill active:bg-fill-strong"
                  data-testid="comic.search.hit"
                  @click="pick(hit)"
                >
                  <span class="eyebrow block">{{ hitEyebrow(hit) }}</span>
                  <span class="excerpt book-title mt-xxs block text-subhead text-ink-muted">{{ hit.pre }}<mark>{{ hit.match }}</mark>{{ hit.post }}</span>
                </button>
              </li>
              <li
                class="figures px-md pt-xxl pb-xs text-center text-meta text-ink-faint"
                data-testid="comic.search.count"
              >
                {{ countText }}
              </li>
            </ol>

            <div
              v-else-if="state === 'noText'"
              class="px-ml pt-ml pb-md"
              data-testid="comic.search.noText"
            >
              <p class="text-callout font-medium">
                {{ words.searchNoText }}
              </p>
              <p class="mt-xs text-subhead text-ink-muted">
                {{ words.searchNoTextDetail }}
              </p>
            </div>

            <div
              v-else-if="state === 'none'"
              class="px-ml pt-ml pb-md"
              data-testid="comic.search.none"
            >
              <p class="text-callout font-medium">
                {{ words.searchNone }}
              </p>
              <p class="mt-xs text-subhead text-ink-muted">
                {{ formatComicWords(words.searchNoneDetail, { query: searched }) }}
              </p>
            </div>
          </div>
          <Transition name="sweep">
            <span
              v-if="busy"
              class="sweep"
              aria-hidden="true"
            />
          </Transition>
          <div
            class="h-(--stroke-hairline) shrink-0 bg-hairline"
            aria-hidden="true"
          />
        </div>

        <div class="relative flex h-(--size-query) shrink-0 items-center gap-sm pr-inset pl-md">
          <span class="glyph flex shrink-0 text-accent"><UiIcon
            name="search"
            :size="19"
          /></span>
          <div class="flex min-w-0 flex-1 items-center gap-sm">
            <input
              ref="input"
              v-model="query"
              type="search"
              inputmode="search"
              enterkeyhint="search"
              autocomplete="off"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
              :aria-label="words.searchPlaceholder"
              :placeholder="words.searchPlaceholder"
              class="min-w-0 flex-1 bg-transparent text-callout text-ink caret-accent outline-none placeholder:text-ink-faint [&::-webkit-search-cancel-button]:hidden"
              data-testid="comic.search.query"
              @keydown.enter.prevent="runNow"
            >
            <button
              v-if="query"
              type="button"
              :aria-label="words.searchClear"
              class="relative flex size-ml shrink-0 items-center justify-center rounded-pill bg-fill-strong text-ink-muted after:absolute after:-inset-ms after:content-['']"
              data-testid="comic.search.clear"
              @pointerdown.prevent
              @click="query = ''"
            >
              <UiIcon
                name="close"
                :size="13"
                bold
              />
            </button>
          </div>
          <div class="flex shrink-0 items-center gap-sm">
            <span
              class="ml-xs h-ml w-(--stroke-hairline) shrink-0 bg-hairline-strong"
              aria-hidden="true"
            />
            <button
              type="button"
              class="min-h-(--size-touch) shrink-0 pl-xs text-body text-ink-muted"
              data-testid="comic.search.cancel"
              @pointerdown.prevent
              @click="close"
            >
              {{ words.searchCancel }}
            </button>
          </div>
        </div>
      </div>
    </section>
  </template>
</template>

<style scoped>
.veil {
  -webkit-backdrop-filter: blur(calc(var(--blur-veil) * var(--glass-scale, 1)));
  backdrop-filter: blur(calc(var(--blur-veil) * var(--glass-scale, 1)));
}
.palette {
  touch-action: none;
}
.list {
  max-height: calc(100dvh - var(--bar-top) - var(--float-bottom) - var(--size-query) - var(--spacing-xl));
  touch-action: pan-y;
  -webkit-mask-image: linear-gradient(to bottom, transparent, black var(--spacing-xxl));
  mask-image: linear-gradient(to bottom, transparent, black var(--spacing-xxl));
}
.list > li + li .hit {
  border-bottom: var(--stroke-hairline) solid var(--color-hairline);
}
.excerpt {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
mark {
  color: var(--color-ink);
  background: var(--color-accent-soft);
  border-radius: var(--radius-cover-sm);
}
.sweep-enter-active {
  transition: opacity var(--duration-quick) var(--ease-standard);
}
.sweep-leave-active {
  transition: opacity var(--duration-sheet-exit) var(--ease-exit);
}
.sweep-enter-from,
.sweep-leave-to {
  opacity: 0;
}
.sweep {
  position: absolute;
  inset: auto 0 0;
  height: var(--stroke-rule);
  overflow: hidden;
}
.sweep::after {
  content: '';
  position: absolute;
  inset: 0;
  width: 40%;
  background: linear-gradient(90deg, transparent, var(--color-accent), transparent);
  animation: sweep calc(var(--duration-caret) * 1.6) var(--ease-standard) infinite;
}
@keyframes sweep {
  from {
    translate: -100% 0;
  }
  to {
    translate: 250% 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .veil,
  .palette,
  .list,
  .sweep,
  .sweep::after {
    transition: none !important;
    animation: none !important;
  }
}
</style>
