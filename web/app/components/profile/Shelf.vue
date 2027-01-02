<script setup lang="ts">
// Your shelf on the Profile (#23): every member's own (stores/shelf.ts: her Library built on the device; the owner's
// published file). "Your shelf" with count, then a card with the newest as Regal's row (ShelfRowCard), up to SHELF_ROW_LIMIT;
// a tapped Book breaks out to the whole screen, Show all opens /profile/shelf whenever a Book stands. Loading: card plain surface; error card says why and retries (offline: once back, stores/shelf.ts); nothing finished: quiet line.
import { ownMemberShelfBookSheet, publishedMemberShelfBookSheet } from '~/data/memberShelf'
import { useLibraryStore } from '~/stores/library'
import { useShelfStore } from '~/stores/shelf'

const { t } = useI18n()
const { count } = useFigures()
const shelf = useShelfStore()
const library = useLibraryStore()
/** Verified Book addresses for the row's own Library; a published file's ids stay unverified and fail closed. */
const shelfBookSheet = computed(() =>
  shelf.source === 'published'
    ? publishedMemberShelfBookSheet()
    : ownMemberShelfBookSheet([...library.reading, ...library.finished]),
)

const books = computed(() => shelf.shelf?.books ?? [])
// The whole shelf, the full-screen Stack, is one tap away whenever there is a Book on it (#214: it
// used to show only above the row's cap, which left most shelves without a way in).
const more = computed(() => books.value.length > 0)
const empty = computed(() => !!shelf.shelf && books.value.length === 0)
</script>

<template>
  <section
    id="shelf"
    :aria-label="t('shelf.card.title')"
    class="flex flex-col gap-md"
    data-testid="profile.shelf"
  >
    <div class="flex h-(--size-button-sm) items-center justify-between gap-md">
      <h2 class="eyebrow">
        {{ t('shelf.card.title') }}
        <span
          v-if="shelf.shelf && !empty"
          class="figures ml-xs text-ink-faint"
          data-testid="profile.shelfCount"
        >{{ count(books.length) }}</span>
      </h2>
      <UiSeeAll
        v-if="more"
        to="/profile/shelf"
        :aria-label="t('shelf.card.allLabel', { count: count(books.length) }, books.length)"
        data-testid="profile.shelfAll"
      >
        {{ t('shelf.card.all') }}
      </UiSeeAll>
    </div>
    <div
      v-if="shelf.loadError && !shelf.shelf"
      class="flex flex-col items-center justify-center gap-md rounded-lg bg-surface-raised px-xl py-xxl text-center shadow-raised edge-faint"
      data-testid="profile.shelfError"
    >
      <p class="text-subhead text-ink-muted">
        {{ shelf.loadError === 'offline' ? t('shelf.offline') : t('shelf.loadError') }}
      </p>
      <UiButton
        v-if="shelf.loadError !== 'offline'"
        tone="secondary"
        size="md"
        :disabled="shelf.loading"
        data-testid="profile.shelfRetry"
        @click="shelf.load()"
      >
        {{ shelf.loading ? t('shelf.loading') : t('shelf.retry') }}
      </UiButton>
    </div>
    <p
      v-else-if="empty"
      class="rounded-lg bg-surface-raised px-xl py-xl text-center text-subhead text-ink-muted shadow-raised edge-faint"
      data-testid="profile.shelfEmpty"
    >
      {{ t('shelf.card.empty') }}
    </p>
    <ShelfRowCard
      v-else
      :limit="SHELF_ROW_LIMIT"
      :label="t('shelf.card.rowLabel')"
      :book-sheet="shelfBookSheet"
      data-testid="profile.shelfRow"
    />
  </section>
</template>
