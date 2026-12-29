<script setup lang="ts">
// Book links (issue #116): the instance's links first, then the member's own, each list in its order
// (stores/linkTemplates.ts), filled from this Book; one it cannot fill (no ISBN) is left out. They all show
// at once, left-aligned with the block. In the page frame they wrap onto as many rows as they need
// (docs/plans/book-hero-metadata.md); in the sheet frame they stay on one horizontally scrollable row
// with a quiet edge fade (scrollbar hidden), keeping Goodreads, Open Library and every configured link.
// In the page frame they keep the quiet dotted row of the store's links alone.
//
// In the sheet's Cover light frame the mock's two external leads always come first — Goodreads and Open
// Library, each with the arrow-up-right external mark (14 px, accent ink, 44 tall touch target) — and every
// link the instance or she configured stays below them, unchanged (never replaced by name, never dropped).
// Goodreads uses the real store answer (`useGoodreadsStore`, data/goodreads `goodreadsUrl`) when the Book is
// known there, else its real search; Open Library uses its edition/work/ISBN page, else its search. They open
// in a new tab. Nothing is looked up except the Goodreads answer the page already asks; hidden when none.
import type { Book, BookSnapshot } from '~/data/books'
import { goodreadsIsbn, goodreadsUrl } from '~/data/goodreads'
import type { BookLink } from '~/data/linkTemplates'
import { useGoodreadsStore } from '~/stores/goodreads'
import { useLinkTemplatesStore } from '~/stores/linkTemplates'

const props = withDefaults(
  defineProps<{
    book: Book | BookSnapshot
    /** Page keeps its quiet dotted row; sheet draws the Cover light external links. */
    frame?: 'sheet' | 'page'
  }>(),
  { frame: 'page' },
)

const { t } = useI18n()
const templates = useLinkTemplatesStore()
const goodreads = useGoodreadsStore()

// After the page has rendered, so the block never holds the page up; the device's copy shows at once.

/** Goodreads' real search: by ISBN when the Book has one, else by title and first author. */
function goodreadsSearchHref(book: Book | BookSnapshot): string {
  const isbn = goodreadsIsbn(book)
  const author = book.authors.find((name) => name.trim())?.trim() ?? ''
  const query = isbn ?? [book.title.trim(), author].filter(Boolean).join(' ')
  return `https://www.goodreads.com/search?q=${encodeURIComponent(query)}`
}

/** The real Goodreads link: the Book's own page when the store knows it (data/goodreads), else its search. */
const goodreadsHref = computed(() => {
  const rating = props.frame === 'sheet' ? goodreads.rating(props.book) : null
  return rating?.goodreadsId ? goodreadsUrl(rating.goodreadsId) : goodreadsSearchHref(props.book)
})

/** Open Library: the edition (or work) when known, else the edition by ISBN, else its search. */
function openLibraryHref(book: Book | BookSnapshot): string {
  if (book.openLibraryEditionKey) return `https://openlibrary.org/books/${encodeURIComponent(book.openLibraryEditionKey)}`
  if (book.isbn13) return `https://openlibrary.org/isbn/${encodeURIComponent(book.isbn13)}`
  if (book.openLibraryWorkKey) return `https://openlibrary.org/works/${encodeURIComponent(book.openLibraryWorkKey)}`
  const author = book.authors.find((name) => name.trim())?.trim() ?? ''
  return `https://openlibrary.org/search?q=${encodeURIComponent([book.title.trim(), author].filter(Boolean).join(' '))}`
}

const links = computed<BookLink[]>(() => {
  const existing = templates.linksFor(props.book)
  if (props.frame !== 'sheet') return existing
  return [
    { label: t('book.goodreads.name'), href: goodreadsHref.value },
    { label: t('links.labelPlaceholder'), href: openLibraryHref(props.book) },
    ...existing,
  ]
})

const list = ref<HTMLElement | null>(null)
const edges = ref({ start: false, end: false })
let resize: ResizeObserver | null = null

/** Only the overflowing sides get a fade; a short row stays clean and unmasked. */
function measureEdges() {
  const element = list.value
  if (!element || props.frame !== 'sheet') {
    edges.value = { start: false, end: false }
    return
  }
  const max = element.scrollWidth - element.clientWidth
  const start = element.scrollLeft > 1
  const end = max > 1 && element.scrollLeft < max - 1
  if (edges.value.start !== start || edges.value.end !== end) edges.value = { start, end }
}

onMounted(() => {
  void templates.load()
  void nextTick(measureEdges)
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(measureEdges)
    if (list.value) resize.observe(list.value)
  }
})
onBeforeUnmount(() => resize?.disconnect())
watch(links, () => void nextTick(() => {
  if (resize && list.value) resize.observe(list.value)
  measureEdges()
}), { deep: true })
</script>

<template>
  <nav v-if="links.length" :aria-label="t('book.links.label')" data-testid="book.links">
    <ul
      ref="list"
      class="flex items-center"
      :class="frame === 'sheet' ? 'sheet-links gap-x-lg text-caption' : 'flex-wrap gap-x-sm gap-y-xs text-meta text-ink-faint'"
      :data-fade-start="frame === 'sheet' && edges.start ? '' : undefined"
      :data-fade-end="frame === 'sheet' && edges.end ? '' : undefined"
      @scroll.passive="measureEdges"
    >
      <li v-for="(link, i) in links" :key="`${i}-${link.href}`" class="flex items-center" :class="frame !== 'sheet' && 'gap-x-sm'">
        <span v-if="frame !== 'sheet' && i > 0" class="dot text-ink-ghost" aria-hidden="true" />
        <a
          :href="link.href"
          target="_blank"
          rel="noopener noreferrer"
          class="link text-ink-muted"
          :class="frame === 'sheet' && 'sheet-link'"
          data-testid="book.link"
        >{{ link.label }}<UiIcon v-if="frame === 'sheet'" class="-rotate-45" name="arrow" :size="14" /></a>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.dot {
  width: var(--spacing-xxs);
  height: var(--spacing-xxs);
  border-radius: var(--radius-pill);
  background: currentColor;
}

.link {
  position: relative;
  text-decoration: underline;
  text-decoration-color: var(--color-hairline-strong);
  text-underline-offset: var(--spacing-xxs);
}

/* The touch target is the size of a fingertip, not of the 11px word. */
.link::after {
  content: '';
  position: absolute;
  inset: 50% calc(-1 * var(--spacing-sm)) auto;
  height: var(--size-touch);
  transform: translateY(-50%);
}

/* Cover light (sheet frame only): the mock's accent text links with the arrow-up-right mark;
   each link is a 44 tall target, no underline or dot; the row scrolls sideways when long. */
.sheet-link {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-height: var(--size-touch);
  color: var(--color-accent-ink);
  text-decoration: none;
}

/* One quiet row: the sheet's links never wrap; an overflow scrolls sideways under
   the finger/trackpad, with the scrollbar out of sight and a soft fade only on an edge
   that hides more content. */
.sheet-links {
  flex-wrap: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  --links-fade-start: var(--color-ink);
  --links-fade-end: var(--color-ink);
  -webkit-mask-image: linear-gradient(to right, var(--links-fade-start) 0, var(--color-ink) var(--spacing-lg), var(--color-ink) calc(100% - var(--spacing-lg)), var(--links-fade-end) 100%);
  mask-image: linear-gradient(to right, var(--links-fade-start) 0, var(--color-ink) var(--spacing-lg), var(--color-ink) calc(100% - var(--spacing-lg)), var(--links-fade-end) 100%);
}
.sheet-links::-webkit-scrollbar {
  display: none;
}
.sheet-links > li {
  flex: none;
  scroll-snap-align: start;
}
.sheet-links[data-fade-start] {
  --links-fade-start: transparent;
}
.sheet-links[data-fade-end] {
  --links-fade-end: transparent;
}
</style>
