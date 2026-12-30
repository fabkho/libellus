<script setup lang="ts">
// The book page (D's book-new / book-reading / book-finished): the page host.
// It keeps the route's Book key and `?with=` friend preselection, the document
// title, the back action, the options action and the edition address replacement
// (utils/bookPageKey.ts; one page through a change of edition, though the address
// changes). Everything under the top bar is the shared Book detail body
// (components/book/DetailBody.vue, composables/useBookDetailContent.ts), the same
// content as the Search preview, with document scroll and a page heading.
import { computed, ref } from 'vue'
import { bookPageKey, followEdition } from '~/utils/bookPageKey'
import { WITH_PARAM } from '~/utils/buddyPreselect'
import { bookOpenHref, bookSheetAllowed } from '~/utils/bookSheet'
import { useSessionStore } from '~/stores/session'
import { useBookPresentation } from '~/composables/useBookPresentation'
import type { BookDetailHost } from '~/composables/useBookDetailContent'

// One page through a change of edition, though the address changes (utils/bookPageKey.ts).
definePageMeta({ layout: 'tabs', screen: 'book', pushed: true, key: bookPageKey })

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
// The rollout changes presentation, never whether a page gets a history entry.
const config = useRuntimeConfig().public
const session = useSessionStore()
const presentation = useBookPresentation()
// The Astra page-first morph is the dev comparison mode; the new sheet uses the page only for cold/wide fallback.
const card = computed(() => presentation.page.value && bookSheetAllowed(config.bookSheet, session.member?.id, config.shelfOwnerId))
const routeKey = computed(() => String(route.params.key))
// The friend a "Potential buddy reads" cover named (`?with=`), passed to the body explicitly.
const withMember = computed(() => route.query[WITH_PARAM])
const title = ref<string | null>(null)
const body = useTemplateRef<BookDetailHost>('body')
const loading = computed(() => body.value?.loading ?? false)
const comicOpening = computed(() => body.value?.comicOpening ?? false)

useHead({ title: () => (title.value ? `${title.value} · ${t('app.name')}` : t('app.name')) })
useFocusHeading(() => !!title.value)

/** The entry now has another Book (#41): the page, showing it already, takes its address in place of the old one. */
function replaceKey(next: string) {
  followEdition(routeKey.value, next)
  void router.replace(bookOpenHref(next, typeof withMember.value === 'string' ? withMember.value : null))
}

function back() {
  // Back to where the member came from, with its scroll; a page opened from a
  // link has nowhere to go back to, so it goes to the Library.
  if (window.history.state?.back) router.back()
  else void router.replace('/library')
}
</script>

<template>
  <div class="relative min-h-dvh" :class="{ 'book-card': card }" data-testid="book.page" :aria-busy="loading || comicOpening || undefined" :inert="comicOpening || undefined">
    <UiTopBar :back-label="t('book.back')" back-testid="book.back" @back="back">
      <template v-if="body?.hasBook" #trailing>
        <span class="book-actions glass edge rounded-pill">
          <UiRoundButton
            v-if="card && body.collectionsAvailable"
            class="book-collect"
            icon="plus"
            :label="t('collections.addTo')"
            data-testid="book.addToCollection"
            @click="body?.openCollections()"
          />
          <UiRoundButton icon="more" :label="t('book.options')" data-testid="book.options" @click="body?.openOptions()" />
        </span>
      </template>
    </UiTopBar>
    <BookDetailBody
      ref="body"
      :page-key="routeKey"
      :with-member="withMember"
      frame="page"
      @replace-key="replaceKey"
      @title-change="title = $event"
      @removed="back"
    />
  </div>
</template>

<style scoped>
.book-actions {
  display: contents;
}
@media (min-width: 48rem) {
  .book-collect {
    display: none;
  }
}

/* The room is paint, not a second scroller. Only clip the two background
   layers, never the controls, focus rings, cover flight or reader. The header
   has a fixed-size place in the document even while its buttons move up. */
@media (width < 48rem) and (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: scroll(root block)) and (animation-range: 0px 1px) {
    .book-card {
      --size-cover-xl: min(var(--size-sheet-cover), 50vw);
      --book-top: max(var(--spacing-book-sheet-top), var(--bar-top));
      --book-lift: calc(var(--book-top) - var(--bar-top) + var(--spacing-md));
      padding-top: calc(var(--book-lift) + var(--spacing-ms));
    }
    .book-card::before {
      content: '';
      pointer-events: none;
      position: absolute;
      inset: 0 0 auto;
      height: calc(100svh - var(--book-top));
      background: linear-gradient(var(--color-surface-sheet) 40%, var(--color-surface));
    }
    /* The top edge already travels with the document; animating its inset
       as well would pull it up twice as fast as the cover. */
    .book-card::before,
    .book-card > :deep(.ambient.shape-page) {
      top: var(--book-top);
    }
    .book-card::before,
    .book-card > :deep(.ambient.shape-page),
    .book-card :deep([data-top-bar]) {
      animation: book-expand linear both;
      animation-timeline: scroll(root block);
      animation-range: 0px var(--spacing-xxxl);
    }
    .book-card :deep([data-top-bar]) {
      animation-name: book-pin;
    }
    /* One glass capsule, still two independent full-size touch targets. */
    .book-actions:has(.book-collect) {
      display: flex;
    }
    .book-actions:has(.book-collect) :deep(.round) {
      background: none;
      box-shadow: none;
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
    }
    .book-card :deep([data-top-bar] .round) {
      width: var(--size-touch);
      height: var(--size-touch);
    }
    /* The shell owns the status-bar veil. Keep its fade and clock contrast,
       but let the jacket scroll through instead of stopping at a solid edge. */
    :global(main:has(.book-card) + .scroll-edge) {
      height: calc(var(--bar-top) + var(--size-touch) + var(--spacing-ms));
      background: linear-gradient(
        color-mix(in srgb, var(--color-surface) 80%, transparent) var(--safe-area-top),
        transparent
      );
    }
  }
}
@keyframes book-expand {
  from { clip-path: inset(0 var(--spacing-ms) 0 round var(--radius-book-sheet) var(--radius-book-sheet) 0 0); }
  to { clip-path: inset(0 round 0); }
}
@keyframes book-pin {
  from { translate: 0 var(--book-lift); inset-inline: var(--spacing-ms); }
  to { translate: 0 0; inset-inline: 0; }
}
</style>
