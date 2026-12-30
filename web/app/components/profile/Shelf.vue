<script setup lang="ts">
// Your shelf on the Profile (#23): every member's own (stores/shelf.ts: her
// Library, built on the device; the owner's published file). Like the Profile's other
// sections: "Your shelf" with how many Books stand on it, and under it a card
// with the newest of them as Regal's row (ShelfRowCard), up to SHELF_ROW_LIMIT.
// A Book tapped there breaks out to the whole screen. Show all opens the whole
// shelf, the full-screen Stack (/profile/shelf), whenever a Book stands on it.
// Before the shelf has come the section is there without its count, and the
// card its plain surface (the row appears with its intro, nothing loading
// shows); when it can't be read, the card says why and tries again (offline:
// once the connection is back, stores/shelf.ts). Nothing finished yet: a quiet
// line in the card's place, no empty row.
import { ownMemberShelfBookSheet, publishedMemberShelfBookSheet } from '~/data/memberShelf'
import { useLibraryStore } from '~/stores/library'
import { useShelfStore } from '~/stores/shelf'

const { t } = useI18n()
const { count } = useFigures()
const shelf = useShelfStore()
const library = useLibraryStore()

const books = computed(() => shelf.shelf?.books ?? [])
// The whole shelf, the full-screen Stack, is one tap away whenever there is a Book on it (#214: it
// used to show only above the row's cap, which left most shelves without a way in).
const more = computed(() => books.value.length > 0)
const empty = computed(() => !!shelf.shelf && books.value.length === 0)
// The row's explicit opt-in (R2): verified own device targets only; a published file's ids stay unverified.
const bookSheet = computed(() =>
  shelf.source === 'published'
    ? publishedMemberShelfBookSheet()
    : ownMemberShelfBookSheet([...library.reading, ...library.finished]),
)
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
      :book-sheet="bookSheet"
      data-testid="profile.shelfRow"
    />
  </section>
</template>
