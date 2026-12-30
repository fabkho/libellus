<script setup lang="ts">
// "You both read" via Regal RegalBooksReel/RegalBooksReelStill (docs/plans/shared-books-slideshow.md D/H; Regal docs/nuxt-layer.md): only Regal-touching piece, loaded through LazyFriendsBothReadReel so Regal/three.js/TresJS are one `regal` chunk fetched near the screen, never precached (build without Regal resolves to app/regal/Absent.vue).
// Reel draws its own first frame (no poster/skeleton, nothing waits for `ready`); `still` fallback for no WebGL/Reduce Motion/Save-Data/error. Passes stable `bothReadReelDocument` (assets, tone, nothing personal; held until `sameReelBooks`), `items`, `library`, `name`, `card`, `autoplay`, `reducedMotion`, `still`; ours are #tooltip and #detail-meta/#detail-actions (no blurb).
// Regal owns pause/dots/pick/Back (`regalReelPick`, no useBackDismiss) and emits `mounted`, `focus`, `manual` (still emits neither of last two); Open book puts Book back first, then pushes its page (cross-fade, no cover flight in v1).
import '#build/nuxt-fonts-global.css'
import '~/assets/css/regal-themed.css'
import { Timer } from 'three'
import type { RegalLibraryFile } from '~/data/export/regalLibraryFile'
import type { BothRead, MemberCard } from '~/data/socialShapes'
import { bookPathOf } from '~/utils/memberProfile'
import { useBookDetail } from '~/composables/useBookDetail'
import { guardTimerVisibility } from '~/utils/threeTimer'

// Three's `Timer`, which TresJS drives the canvas's loop with, leaks its `visibilitychange` listener and then throws
// from inside it (utils/threeTimer.ts: the whole defect). Guarded before Regal's component renders below, so every
// canvas the app builds is covered. Delete with the util once TresJS balances its own connect/disconnect.
guardTimerVisibility(Timer)

const props = defineProps<{ items: readonly BothRead[]; library: RegalLibraryFile; name: string; card: MemberCard | null; autoplay?: boolean; reducedMotion?: boolean; still?: boolean }>()
const emit = defineEmits<{ mounted: []; focus: [index: number]; manual: [] }>()
// The component is on the page (the chunk is in): the section stops holding the space for it. Nothing else waits for it.
onMounted(() => emit('mounted'))

const { t } = useI18n()
const bookDetail = useBookDetail()
const byId = computed(() => new Map(props.items.map((item) => [item.book.id, item])))

// Regal's own words (the pause button, "Book {n} of {count}", the keys hint, the details' actions) in the app's language.
const labels = computed(() => ({
  pause: t('member.bothReadPause'),
  play: t('member.bothReadPlay'),
  // Regal fills `{n}` and `{count}` itself (fillLabel): vue-i18n would put an empty string for a placeholder given no value, so they are handed back as they are.
  slide: t('member.bothReadSlide', { n: '{n}', count: '{count}' }),
  keys: t('member.bothReadKeys'),
  // The ring on the reel's empty stage while its covers come (Regal's, role=status): the section draws no spinner of its own.
  loading: t('member.bothReadLoading'),
  open: t('member.bothReadOpen'),
  showBack: t('shelf.detail.showBack'),
  showFront: t('shelf.detail.showFront'),
  putBack: t('shelf.detail.putBack'),
}))

/** Open book: the Book is already back; open the owner-gated 2D Book sheet (fallback page for non-owner/wide). */
function onOpen(event: { id: string }) {
  const item = byId.value.get(event.id)
  const to = item ? bookPathOf(item.book) : null
  if (!to) return
  if (bookDetail) void bookDetail.openBook(to, { origin: 'standard' })
  else void navigateTo(to)
}
</script>

<template>
  <!-- The fallback: the reel's first frame as a still, the same pills and caption (the title opens the Book: the still has no events). -->
  <RegalBooksReelStill
    v-if="still"
    class="both-read-reel regal-themed"
    data-testid="member.bothRead.still"
    theme="auto"
    :library="props.library"
    :label="t('member.bothReadLabel', { name })"
    :labels="labels"
    :autoplay="autoplay ?? true"
    :reduced-motion="reducedMotion"
  >
    <template #tooltip="{ book }">
      <FriendsBothReadCaption
        v-if="byId.get(book.id)"
        :item="byId.get(book.id)!"
        :card="card"
        :name="name"
        link
      />
    </template>
  </RegalBooksReelStill>
  <RegalBooksReel
    v-else
    class="both-read-reel regal-themed"
    data-testid="member.bothRead.reel"
    theme="auto"
    rotate="turntable"
    :library="props.library"
    :label="t('member.bothReadLabel', { name })"
    :labels="labels"
    :accessible-list="false"
    :autoplay="autoplay ?? true"
    :reduced-motion="reducedMotion"
    @focus="(event) => emit('focus', event.index)"
    @manual="emit('manual')"
    @open="onOpen"
  >
    <template #tooltip="{ book }">
      <FriendsBothReadCaption
        v-if="byId.get(book.id)"
        :item="byId.get(book.id)!"
        :card="card"
        :name="name"
      />
    </template>
    <template #detail-meta="{ book }">
      <p
        v-if="byId.get(book.id)"
        class="eyebrow flex flex-wrap items-center gap-x-sm gap-y-xs"
        data-testid="member.bothRead.detailMeta"
      >
        <span
          v-if="byId.get(book.id)!.hers.rating"
          class="flex items-center gap-xs"
          role="img"
          :aria-label="t('member.bothReadHers', { name, rating: ratingText(byId.get(book.id)!.hers.rating) })"
        >
          <span aria-hidden="true">{{ name }}</span>
          <UiStars
            aria-hidden="true"
            :quarters="byId.get(book.id)!.hers.rating"
            size="sm"
            :show-value="false"
          />
        </span>
        <span
          v-if="byId.get(book.id)!.mine.rating"
          class="flex items-center gap-xs"
          role="img"
          :aria-label="t('member.bothReadMine', { rating: ratingText(byId.get(book.id)!.mine.rating) })"
        >
          <span aria-hidden="true">{{ t('member.bothReadYou') }}</span>
          <UiStars
            aria-hidden="true"
            :quarters="byId.get(book.id)!.mine.rating"
            size="sm"
            :show-value="false"
          />
        </span>
      </p>
    </template>
    <template #detail-actions="{ book, close, flip, face, open }">
      <UiButton
        tone="secondary"
        size="sm"
        data-testid="member.bothRead.flip"
        @click="flip"
      >
        {{ face === 'front' ? t('shelf.detail.showBack') : t('shelf.detail.showFront') }}
      </UiButton>
      <UiButton
        tone="secondary"
        size="sm"
        data-testid="member.bothRead.putBack"
        @click="close"
      >
        {{ t('shelf.detail.putBack') }}
      </UiButton>
      <!-- A Manual book or an unverified one has no page to open (bookPathOf). -->
      <UiButton
        v-if="byId.get(book.id) && bookPathOf(byId.get(book.id)!.book)"
        tone="plain"
        size="sm"
        class="ml-auto"
        data-testid="member.bothRead.openBook"
        @click="open"
      >
        {{ t('member.bothReadOpen') }}
      </UiButton>
    </template>
  </RegalBooksReel>
</template>

<style scoped>
/* The reel and the still are as tall as their own stage and slot (`--regal-reel-height`, `--regal-reel-overlap`): nothing
   here sets a height, so the card is the reel's and does not change at the handover. A Book broken out is drawn over the whole screen, above the header and the tab bar (z 20), the search and a
   cover's flight (45), under the barcode scanner (80): as Your shelf's row. The details sit one above. A row inside
   a sheet sets `--shelf-row-z`. */
.both-read-reel {
  --regal-reel-z-index: var(--shelf-row-z, 50);
}
</style>
