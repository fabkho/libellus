<script setup lang="ts">
// Home's Your friends card (social v1, U8; "Lit feature" mock): the week's finished Book in a UiLitCard
// lit by its cover. Cover/title open the Book with cover flight (Manual opens nothing); avatar/name open
// her page; review folded at 3 lines (More). Props card/eager; test ids `home.friendsFeature` (+ suffixes).
import type { FriendsCard } from '~/utils/friendsView'
import { useBookStore } from '~/stores/book'
import { likeable } from '~/utils/likes'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const props = defineProps<{ card: FriendsCard; eager?: boolean }>()
// Her "You both read" asked for as her name comes into view (composables/useFriendWarm.ts).
useFriendLinksInView()

const { t } = useI18n()
const books = useBookStore()

const name = computed(() => props.card.member.name?.trim() || t('member.someone'))
const verb = computed(() => t(`feed.${props.card.verb}`))
const book = computed(() => shownBook(props.card.book, t('book.outsideCatalogue')))
const bookPath = computed(() => `/book/${book.value.id}`)
const showHeart = computed(() => likeable(props.card))
// Want to read: not on a Manual book (the control says nothing for one).
const showWant = computed(() => !book.value.manual)

// The review: three lines, and `More` only when there is more than three lines of it.
const review = useTemplateRef<HTMLElement>('review')
const expanded = ref(false)
const clamped = ref(false)
function measure() {
  const el = review.value
  if (el && !expanded.value) clamped.value = el.scrollHeight > el.clientHeight + 1
}
let observer: ResizeObserver | null = null
// The review's line is there once it is drawn (a folded one is not, until *Show anyway*): measured and watched from then on.
watch(
  review,
  (el) => {
    observer?.disconnect()
    if (!el) return
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      observer ??= new ResizeObserver(measure)
      observer.observe(el)
    }
  },
  { flush: 'post', immediate: true },
)
onBeforeUnmount(() => observer?.disconnect())

/** More goes away once it is pressed: focus moves to the review it opened, so it is not lost (a11y). */
async function unfold() {
  expanded.value = true
  await nextTick()
  review.value?.focus()
}
</script>

<template>
  <UiLitCard
    v-slot="{ onFallback }"
    :colors="book.coverColors"
    :title="book.title"
    class="flex items-start gap-ml p-inset"
    data-testid="home.friendsFeature"
  >
    <BookLink
      v-if="!book.manual && !book.unverified"
      :to="bookPath"
      class="relative shrink-0"
      tabindex="-1"
      aria-hidden="true"
      data-testid="home.friendsFeature.cover"
      @press="books.prefetch(book.id, book)"
    >
      <UiBookCover
        decorative
        :title="book.title"
        :authors="book.authors"
        v-bind="coverImage(book, 'lg', coverHosts)"
        :thumbhash="book.coverThumbhash"
        :colors="book.coverColors"
        size="lg"
        glow
        :eager="eager"
        @fallback="onFallback"
      />
    </BookLink>
    <span
      v-else
      class="relative shrink-0"
    >
      <UiBookCover
        decorative
        :title="book.title"
        :authors="book.authors"
        v-bind="coverImage(book, 'lg', coverHosts)"
        :thumbhash="book.coverThumbhash"
        :colors="book.coverColors"
        size="lg"
        glow
        :eager="eager"
        @fallback="onFallback"
      />
    </span>

    <div class="relative flex min-w-0 flex-1 flex-col items-start gap-xs">
      <div class="flex min-w-0 flex-wrap items-center gap-x-sm gap-y-xxs text-subhead">
        <NuxtLink
          :to="`/friends/${card.member.id}`"
          class="reach flex min-w-0 items-center gap-sm"
          data-testid="home.friendsFeature.member"
        >
          <FriendsAvatar :card="card.member" />
          <span class="truncate font-medium">{{ name }}</span>
        </NuxtLink>
        <span class="min-w-0 text-ink-muted">{{ verb }}</span>
      </div>

      <BookLink
        v-if="!book.manual && !book.unverified"
        :to="bookPath"
        class="reach book-title text-callout"
        data-testid="home.friendsFeature.title"
        @press="books.prefetch(book.id, book)"
      >
        {{ book.title }}
      </BookLink>
      <span
        v-else
        class="book-title text-callout"
        data-testid="home.friendsFeature.title"
      >{{ book.title }}</span>

      <UiStars
        v-if="card.rating"
        :quarters="card.rating"
        data-testid="home.friendsFeature.stars"
      />

      <FriendsLikeError
        v-if="showHeart"
        :row="card"
        testid="home.friendsFeature.like"
      />

      <FriendsReviewFold
        v-if="card.review"
        :folded="card.folded"
        :name="name"
        testid="home.friendsFeature.folded"
      >
        <p
          ref="review"
          tabindex="-1"
          class="book-title text-subhead text-ink-muted italic"
          :class="!expanded && 'line-clamp-3'"
          data-testid="home.friendsFeature.review"
        >
          {{ card.review }}
        </p>
        <button
          v-if="clamped && !expanded"
          type="button"
          class="-mt-xs -mb-sm min-h-(--size-touch) text-caption text-ink-faint hover:text-ink-muted"
          data-testid="home.friendsFeature.more"
          @click="unfold"
        >
          {{ t('feed.more') }}
        </button>
      </FriendsReviewFold>
    </div>

    <!-- At the card's right edge, centred on its cover (the same column as the rows': Want to read on top, the heart under it). -->
    <FriendsRowActions
      class="relative"
      cover="lg"
      :book="showWant ? book : null"
      :like="showHeart ? card : null"
      :name="name"
      :owner="card.member.id"
      :title="book.title"
      want-testid="home.friendsFeature.wantToRead"
      like-testid="home.friendsFeature.like"
    />
  </UiLitCard>
</template>

<style scoped>
/* A link drawn smaller than a finger: its 44 px target is an invisible box centred on it, as UiButton's. */
.reach {
  position: relative;
}
.reach::after {
  position: absolute;
  inset: 50% 0 auto;
  height: var(--size-touch);
  content: '';
  transform: translateY(-50%);
}
</style>
