<script setup lang="ts">
// "More from the author", first section under the Book page's About (BookSection pattern, components/book/Section.vue): the first author's name linked to her page, up to three other works as her latest (latest year first, yearless last, the Book itself left out; her status each; a tap opens the Book with cover flight), and "Show all <n>".
// Nothing else about her: no portrait, intro or credits (her page's). Her page is the one `authors.load` fetches and the device keeps (a dozen), so seen works show offline; the author is the first linked author, or for a Manual book the first credits resolve by name (`creditsAsk` / `loadForCredits`).
// No author, no other works known, or a page that has not come (offline, error): no section, never an error state.
import type { Book, BookSnapshot } from '~/data/books'
import { useAuthorsStore } from '~/stores/authors'

const props = defineProps<{ book: Book | BookSnapshot; bookKey: string }>()

// The hosts its rows (WorkRow) draw their covers with: direct, as before own covers (only the Library's row and the reel
// go through `/cover`, docs/plans/owned-covers.md §5), so the prefetch asks for exactly the addresses the rows will.
const coverHosts = { ...useCoverHosts(), proxy: false }

const { t } = useI18n()
const authors = useAuthorsStore()

/** The stored Book's id (a search result has none yet); Manual books have no linked author rows. */
const catalogueId = computed(() => ('id' in props.book ? props.book.id : null))
/** The credits the hero line asks with; a Manual book has only these to resolve her by name. */
const credits = computed(() => creditsAsk(props.book.authors, props.book.openLibraryWorkKey, props.book.authorKeys))
/** The Catalogue's authors when it has them, else the authors those credits resolved. */
const linked = computed(() => linkedAuthors(catalogueId.value ? authors.ofBook(catalogueId.value) : undefined, authors.ofCredits(credits.value)))
/** The first author in credit order, by link or by name. */
const authorKey = computed(() => rowAuthorKey(linked.value))
const near = ref(false)

// The hero asks for the Catalogue's links. With none, resolve the same credits
// it uses; a Manual book is never enriched, so its credited name is the way in.
watch(
  () => [near.value, credits.value, linked.value.length] as const,
  ([isNear, ask, count]) => {
    if (isNear && !count) void authors.loadForCredits(ask)
  },
  { immediate: true },
)
watch(
  [near, authorKey],
  ([isNear, key]) => {
    if (isNear && key) void authors.load(key)
  },
  { immediate: true },
)

const more = computed(() => {
  const key = authorKey.value
  if (!key) return null
  return moreFromAuthor(authors.page(key)?.page, {
    bookId: catalogueId.value,
    key: props.bookKey,
    isbn13: props.book.isbn13,
    title: props.book.title,
  })
})

// Her works' covers are asked for as soon as her page arrives, not on scroll into view: OpenLibrary answers in ~575 ms (p90 1.1 s, docs/covers.md), so a cover asked then pops in a second late.
// At most the section's own rows (`MORE_FROM_AUTHOR`), each once, at the row's size; the rows are `eager` for the same reason (a lazy image in a still-opening section waits).
const prefetched = new Set<string>()
watch(
  more,
  (shown) => {
    if (!shown || typeof Image === 'undefined') return
    for (const url of coversToPrefetch(shown.works, 'sm', coverHosts, MORE_FROM_AUTHOR, window.devicePixelRatio || 1)) {
      if (prefetched.has(url)) continue
      prefetched.add(url)
      new Image().src = url
    }
  },
  { immediate: true },
)
</script>

<template>
  <BookSection
    v-model:near="near"
    :show="Boolean(more)"
    :title="t('book.authorMore')"
    testid="book.authorMore"
  >
    <template v-if="more">
      <NuxtLink
        :to="`/author/${more.author.key}`"
        class="-ml-sm -mt-xs mb-xs flex min-h-(--size-touch) items-center gap-xxs px-sm text-body-large font-medium text-ink"
        data-testid="book.authorMoreLink"
      >
        <span
          class="min-w-0 wrap-anywhere"
          data-testid="book.authorMoreName"
        >{{ more.author.name }}</span>
        <UiIcon
          name="chevron"
          :size="12"
          class="shrink-0 text-ink-faint"
        />
      </NuxtLink>

      <ul :aria-label="t('book.authorMoreWorks', { name: more.author.name })">
        <AuthorWorkRow
          v-for="(work, index) in more.works"
          :key="work.workId ?? work.entry?.entryId ?? `${work.title}-${index}`"
          :work="work"
          testid="book.authorMoreWork"
          :author="more.author.name"
          eager
        />
      </ul>
      <NuxtLink
        v-if="more.more"
        :to="`/author/${more.author.key}`"
        class="figures -ml-sm flex min-h-(--size-touch) items-center gap-xxs px-sm text-footnote text-ink-muted"
        data-testid="book.authorMoreAll"
      >
        {{ t('author.showAll', { count: more.total }) }}
        <UiIcon
          name="chevron"
          :size="12"
        />
      </NuxtLink>
    </template>
  </BookSection>
</template>
