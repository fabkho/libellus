<script setup lang="ts">
// Book links (issue #116) on the book page's metadata block: the instance's links first, then the member's, each in
// its order (stores/linkTemplates.ts), filled from this Book; one it cannot fill is left out. All show at once,
// wrapping, dots between them, opening in a new tab (docs/plans/book-hero-metadata.md); hidden when none.
import type { Book, BookSnapshot } from '~/data/books'
import { useLinkTemplatesStore } from '~/stores/linkTemplates'

const props = defineProps<{ book: Book | BookSnapshot }>()

const { t } = useI18n()
const templates = useLinkTemplatesStore()

// After the page has rendered, so the block never holds the page up; the device's copy shows at once.
onMounted(() => void templates.load())

const links = computed(() => templates.linksFor(props.book))
</script>

<template>
  <nav
    v-if="links.length"
    :aria-label="t('book.links.label')"
    data-testid="book.links"
  >
    <ul class="flex flex-wrap items-center gap-x-sm gap-y-xs text-meta text-ink-faint">
      <li
        v-for="(link, i) in links"
        :key="`${i}-${link.href}`"
        class="flex items-center gap-x-sm"
      >
        <span
          v-if="i > 0"
          class="dot text-ink-ghost"
          aria-hidden="true"
        />
        <a
          :href="link.href"
          target="_blank"
          rel="noopener noreferrer"
          class="link text-ink-muted"
          data-testid="book.link"
        >{{ link.label }}</a>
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
</style>
