<script setup lang="ts">
// One compact feed entry (social v1, §C 15 and 18): cover at `sm` (40 px, as in the batch sheet), avatar (22 px) and name link with what she did, serif title (two lines max), authors with her stars when any, review folded at two lines with `More`. Cover and title open the Book (UiPressLink, cover flies); a Manual book opens nothing, a follower cannot read it but still sees title and stars; the cover is decorative since the title is written beside it.
// A row has 14 px (`--spacing-inset`) above and below its content for the 44 px icon touch boxes (`--row-pad`, read by FriendsRowActions), avatar line 8 px (`--spacing-sm`) above title and authors 2 px (`--spacing-xxs`) below; the placeholder matches so nothing moves. `compact` is Home's (no review), `bare` the batch sheet's (no repeated avatar line), `dayLabel` the line-end day word, `testid` the row's (parts add Member, Book, Review, More, WantToRead, Like).
// Right edge: action column centred on the cover (FriendsRowActions, same on Home's card and member rows), 56 px wide with the compact 24 px `UiPulseHeart` pill under Want to read (finished, reviewed or started; not Manual), the heart on finished reads only; a spoiler-flagged review she may not read yet is folded behind *Show anyway* (FriendsReviewFold), stars stay.
import type { FeedEntry } from '~/data/feed'
import { useBookStore } from '~/stores/book'
import { likeable } from '~/utils/likes'
import { carriesWantToRead } from '~/utils/wantToRead'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const props = defineProps<{
  entry: FeedEntry
  testid: string
  compact?: boolean
  bare?: boolean
  dayLabel?: string | null
  eager?: boolean
}>()

const { t } = useI18n()
const books = useBookStore()

const name = computed(() => props.entry.member.name?.trim() || t('member.someone'))
const verb = computed(() => t(`feed.${feedVerbKey(props.entry.kind, props.entry.again)}`))
const book = computed(() => shownBook(props.entry.book, t('book.outsideCatalogue')))
const bookPath = computed(() => `/book/${book.value.id}`)
const authorLine = computed(() => formatAuthors(book.value.authors, t('common.etAl')))
const showReview = computed(() => Boolean(props.entry.review) && !props.compact)
// The Want to read button: on what a friend finished, reviewed or started (not on Home's compact rows).
const showWant = computed(() => carriesWantToRead(props.entry.kind) && !props.compact)
const showHeart = computed(() => likeable(props.entry) && !props.compact)

// The review: two lines, and `More` only when there is more than two lines of it.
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
  <li
    class="flex items-start gap-ms py-inset [--row-pad:var(--spacing-inset)]"
    :data-testid="testid"
  >
    <BookLink
      v-if="!book.manual && !book.unverified"
      :to="bookPath"
      class="shrink-0"
      tabindex="-1"
      aria-hidden="true"
      @press="books.prefetch(book.id, book)"
    >
      <UiBookCover
        decorative
        :title="book.title"
        :authors="book.authors"
        v-bind="coverImage(book, 'sm', coverHosts)"
        :thumbhash="book.coverThumbhash"
        :colors="book.coverColors"
        size="sm"
        :eager="eager"
      />
    </BookLink>
    <span
      v-else
      class="shrink-0"
    >
      <UiBookCover
        decorative
        :title="book.title"
        :authors="book.authors"
        v-bind="coverImage(book, 'sm', coverHosts)"
        :thumbhash="book.coverThumbhash"
        :colors="book.coverColors"
        size="sm"
        :eager="eager"
      />
    </span>

    <div class="flex min-w-0 flex-1 flex-col items-start">
      <div
        v-if="!bare"
        class="who mb-sm flex min-h-(--size-avatar) w-full min-w-0 items-start justify-between gap-sm"
      >
        <div class="flex min-h-(--size-avatar) min-w-0 flex-wrap items-center gap-x-sm text-subhead">
          <NuxtLink
            :to="`/friends/${entry.member.id}`"
            class="reach reach-who flex min-w-0 items-center gap-sm"
            :data-testid="`${testid}Member`"
          >
            <FriendsAvatar :card="entry.member" />
            <span class="truncate font-medium">{{ name }}</span>
          </NuxtLink>
          <span class="min-w-0 text-ink-muted">{{ verb }}</span>
        </div>
        <span
          v-if="dayLabel"
          class="eyebrow shrink-0 pt-xs"
          :data-testid="`${testid}Day`"
        >{{ dayLabel }}</span>
      </div>

      <!-- The title may take two lines (a long one is still the Book); the link's 44 px box is its ::after, so the clamp is on the span inside. -->
      <BookLink
        v-if="!book.manual && !book.unverified"
        :to="bookPath"
        class="reach reach-title book-title min-w-(--size-touch) text-callout"
        :data-testid="`${testid}Book`"
        @press="books.prefetch(book.id, book)"
      >
        <span class="line-clamp-2">{{ book.title }}</span>
      </BookLink>
      <span
        v-else
        class="book-title line-clamp-2 text-callout"
        :data-testid="`${testid}Book`"
      >{{ book.title }}</span>

      <div
        v-if="authorLine || entry.rating"
        class="mt-xxs flex w-full min-w-0 items-center justify-between gap-sm"
      >
        <p
          v-if="authorLine"
          class="min-w-0 truncate text-caption text-ink-muted"
        >
          {{ authorLine }}
        </p>
        <UiStars
          v-if="entry.rating"
          :quarters="entry.rating"
          class="ml-auto shrink-0"
          :data-testid="`${testid}Stars`"
        />
      </div>
      <FriendsLikeError
        v-if="showHeart"
        :row="entry"
        :testid="`${testid}Like`"
      />

      <FriendsReviewFold
        v-if="showReview"
        :folded="entry.folded"
        :name="name"
        :testid="`${testid}Folded`"
      >
        <p
          ref="review"
          tabindex="-1"
          class="book-title mt-xs text-subhead text-ink-muted italic"
          :class="!expanded && 'line-clamp-2'"
          :data-testid="`${testid}Review`"
        >
          {{ entry.review }}
        </p>
        <button
          v-if="clamped && !expanded"
          type="button"
          class="reach min-w-(--size-touch) text-left text-caption text-ink-faint hover:text-ink-muted"
          :data-testid="`${testid}More`"
          @click="unfold"
        >
          {{ t('feed.more') }}
        </button>
      </FriendsReviewFold>
    </div>

    <FriendsRowActions
      cover="sm"
      :book="showWant ? book : null"
      :like="showHeart ? entry : null"
      :name="name"
      :owner="entry.member.id"
      :title="book.title"
      :want-testid="`${testid}WantToRead`"
      :like-testid="`${testid}Like`"
    />
  </li>
</template>

<style scoped>
/* Her avatar is the small one: UiAvatar reads its size from --size-avatar, turned down here for the row's first line. */
.who {
  --size-avatar: var(--size-avatar-sm);
}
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
.reach-who,
.reach-title {
  /* WCAG 2.2's 24 px target is the link's own box (axe does not count the ::after); the 2 px over its 22 px line are
     taken back by the negative margins, so the row keeps its compact height. */
  display: flex;
  min-height: 24px;
  align-items: center;
  margin-block: -1px;
}
/* Her name and the title are two lines, 8 px apart (`.who`'s `mb-sm`): two 44 px boxes cannot both be centred on
   them. The name's box reaches up into the row's padding and down 3 px past its line; the title's starts 1 px into
   its line and reaches down over the authors line, which is not a target. Each is 44 px tall, and the 8 px gap leaves
   them 6 px apart, so neither covers the other; the links' own 24 px boxes are 6 px apart as well. */
.reach-who::after {
  inset: auto 0 auto;
  top: calc(var(--size-avatar-sm) + var(--spacing-xs) - var(--size-touch));
  transform: none;
}
.reach-title::after {
  inset: auto 0 auto;
  top: var(--spacing-xxs);
  transform: none;
}
</style>
