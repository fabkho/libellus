<script setup lang="ts">
// The Book's About section (DetailBody): description with its five-line clamp and More, loading skeleton, and the
// BookMeta grid below or alone. 48 above About, 32 above the pair. Expanded state is local, resets on a true key/edition
// change not late metadata; the section element is exposed as `about` for edition-change capture.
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
  /** Page keeps its current framing; sheet draws the flat About block. */
  frame?: 'sheet' | 'page'
  /** A returned Book sheet restores the expanded About before its scroll is applied. */
  restoreExpanded?: boolean
  }>(),
  { frame: 'page', restoreExpanded: false },
)
const emit = defineEmits<{ expanded: [boolean] }>()

const { t } = useI18n()

// Long enough to be cut at five lines: then "More" shows the rest.
const long = computed(() => props.description.length > 320 || props.description.split('\n').length > 5)
const expanded = ref(false)
watch(() => props.bookKey, () => (expanded.value = false))
watch(expanded, (value) => emit('expanded', value), { immediate: true, flush: 'sync' })
watch(() => props.restoreExpanded, (value) => { if (value) expanded.value = true }, { immediate: true })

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
       mock's panel C, `.cardmeta.alone`). In the sheet frame it is its own flat block, with no empty block when it has
       nothing to say (BookMeta renders nothing then). -->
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

/* Flat page (sheet frame only): below the action, About and its facts join the
   sheet surface with no card frame; the page supplies the shared padding. */
.sheet-card.sheet-about-card {
  margin: 0;
  padding: 0;
  border-radius: 0;
  background: none;
  box-shadow: none;
}
.sheet-about-card h2.eyebrow {
  font: var(--text-title--font-weight) var(--text-title)/var(--text-title--line-height) var(--font-serif);
  color: var(--color-ink);
  letter-spacing: normal;
  text-transform: none;
}
.sheet-about-card .clamped {
  -webkit-line-clamp: 4;
}
.sheet-about-card [data-testid='book.more'] {
  color: var(--color-accent-ink);
}
.sheet-about-card [data-testid='book.description'] {
  font-size: var(--text-body);
  line-height: var(--text-body--line-height);
}
/* The facts sit under the blurb behind the hairline the mock draws (no :deep: the Meta root
   carries the parent scope, and the standalone Meta block is its own .sheet-about-card root). */
.sheet-about-card [data-testid='book.thisEdition'] {
  margin-top: var(--spacing-sm);
  padding-top: var(--spacing-ml);
  border-top: var(--stroke-hairline) solid var(--color-hairline);
}
</style>
