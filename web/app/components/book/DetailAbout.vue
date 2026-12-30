<script setup lang="ts">
// The Book's About section (components/book/DetailBody.vue): what it is about with
// the five-line clamp and More, the loading skeleton while the description is
// still asked for, and the BookMeta grid (components/book/Meta.vue) under the
// text or standing alone for a Book with no description yet. The action, About
// and the pair after them are three sections with room between them: 48 above
// About, 32 above the pair (DetailBody).
//
// The expanded state is local and resets on a true key/edition change, not on
// late metadata (`book-key` is the body's active detail key). The section's
// element is exposed as `about` for the body's edition-change capture; no
// copied ids survive in its dead copy (composables/useEditionChange.ts).
import type { Book, BookSnapshot } from '~/data/books'
import type { LibraryEntry } from '~/data/library'

const props = withDefaults(
  defineProps<{
  /** The Book shown, or null while it is still loading or missing. */
  book: Book | BookSnapshot | null
  /** Her Library entry, or null when the Book is not in her Library. */
  entry: LibraryEntry | null
  /** What the Book is about, already resolved (Library, search result or source). */
  description: string
  /** The description is still being asked for (a Library copy without one). */
  aboutLoading: boolean
  /** The About block arrived after the rest: fade it in. */
  aboutArriving: boolean
  /** The body's active detail key: a true change resets the expansion. */
  bookKey: string
  /** Page keeps its current framing; sheet draws the Cover light About card. */
  frame?: 'sheet' | 'page'
  }>(),
  { frame: 'page' },
)

const { t } = useI18n()

// Long enough to be cut at five lines: then "More" shows the rest.
const long = computed(() => props.description.length > 320 || props.description.split('\n').length > 5)
const expanded = ref(false)
watch(() => props.bookKey, () => (expanded.value = false))

const aboutEl = useTemplateRef<HTMLElement>('aboutEl')
defineExpose({ about: aboutEl })
</script>

<template>
  <section
    v-if="description"
    ref="aboutEl"
    class="relative px-ml pt-xxl"
    :class="[{ arrive: aboutArriving }, frame === 'sheet' && 'sheet-card sheet-about-card']"
    data-testid="book.about"
  >
    <h2 class="eyebrow mb-ms">
      {{ t('book.about') }}
    </h2>
    <p
      class="text-subhead whitespace-pre-line text-ink-muted wrap-anywhere"
      :class="long && !expanded && 'clamped'"
      data-testid="book.description"
    >
      {{ description }}
    </p>
    <button
      v-if="long && (!expanded || frame === 'sheet')"
      :aria-expanded="expanded"
      type="button"
      class="-ml-sm min-h-(--size-touch) px-sm text-subhead font-medium text-ink"
      data-testid="book.more"
      @click="expanded = !expanded"
    >
      {{ expanded ? t('book.links.less') : t('book.more') }}
    </button>
    <!-- 16 under the text, or under More's own 44 px box when the button is there (the mock measures the same gap either way). -->
    <template v-if="frame === 'sheet'">
      <BookMeta
        v-if="book"
        class="mt-md"
        :book="book"
        :entry="entry"
        frame="sheet"
      />
    </template>
    <template v-else>
      <BookMeta
        v-if="book"
        class="mt-md"
        :book="book"
        :entry="entry"
      />
    </template>
  </section>
  <section
    v-else-if="aboutLoading"
    class="relative px-ml pt-xxl"
    :class="frame === 'sheet' && 'sheet-card sheet-about-card'"
    data-testid="book.aboutLoading"
  >
    <span
      class="line eyebrow-line mb-ms w-1/4"
      aria-hidden="true"
    ><span
      class="skeleton wave w-full"
      :style="{ '--wave': 0.6 }"
    /></span>
    <div
      class="description-space"
      aria-hidden="true"
    >
      <span
        v-for="i in 4"
        :key="i"
        class="line subhead-line"
        :class="i === 4 ? 'w-2/3' : 'w-full'"
      ><span
        class="skeleton wave w-full"
        :style="{ '--wave': 0.6 + i * 0.1 }"
      /></span>
    </div>
    <template v-if="frame === 'sheet'">
      <BookMeta
        v-if="book"
        class="mt-md"
        :book="book"
        :entry="entry"
        frame="sheet"
      />
    </template>
    <template v-else>
      <BookMeta
        v-if="book"
        class="mt-md"
        :book="book"
        :entry="entry"
      />
    </template>
  </section>
  <!-- A Book with no description (a Catalogue row the check has not written yet) has no About to head, and still has an
       edition to name: the block stands alone, 12 under the action, where the quiet "This edition:" line used to (the
       mock's panel C, `.cardmeta.alone`). In the sheet frame it is its own card, with no empty card when it has nothing
       to say (BookMeta renders nothing then). -->
  <template v-else-if="frame === 'sheet' && book">
    <BookMeta
      class="sheet-card sheet-about-card sheet-meta-card"
      :book="book"
      :entry="entry"
      frame="sheet"
    />
  </template>
  <BookMeta
    v-else-if="book"
    class="relative px-ml mt-ms"
    :book="book"
    :entry="entry"
  />
</template>

<style scoped>
/* Four visible placeholder lines; room for the five-line clamp and More's touch target. */
.description-space {
  min-height: calc(5 * var(--text-subhead--line-height) + var(--size-touch));
}
.clamped {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
}
/* A placeholder line at the height of the text it stands for (as the author page's). */
.line {
  display: flex;
  align-items: center;
}
.line > * {
  height: 62%;
}
.subhead-line {
  height: var(--text-subhead--line-height);
}
.eyebrow-line {
  height: var(--text-eyebrow--line-height);
}

/* Cover light (sheet frame only): About and its facts make one raised card. The sheet
   supplies --book-card-fill (its translucent fill) and --book-card-edge (its inset
   border colour); the fallbacks keep the card lit if it is ever shown without them. */
.sheet-card.sheet-about-card {
  margin: var(--spacing-md) var(--spacing-ml) 0;
  padding: var(--spacing-sheet-card) var(--spacing-sheet-card) var(--spacing-ms);
  border-radius: var(--radius-lg);
  background: var(--book-card-fill, linear-gradient(color-mix(in srgb, var(--color-accent) 5%, var(--color-surface-raised)), var(--color-surface-raised) 75%));
  box-shadow:
    var(--shadow-raised),
    inset 0 0 0 var(--stroke-hairline) var(--book-card-edge, var(--color-hairline));
}
.sheet-about-card h2.eyebrow {
  color: var(--color-ink-muted);
}
.sheet-about-card .clamped {
  -webkit-line-clamp: 4;
}
.sheet-about-card [data-testid='book.more'] {
  color: var(--color-accent-ink);
}
/* The facts sit under the blurb behind the hairline the mock draws (no :deep: the Meta root
   carries the parent scope, and the standalone Meta card is its own .sheet-about-card root). */
.sheet-about-card [data-testid='book.thisEdition'] {
  margin-top: var(--spacing-xs);
  padding-top: var(--spacing-md);
  border-top: var(--stroke-hairline) solid var(--color-hairline-strong);
}
</style>
