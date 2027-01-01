<script setup lang="ts">
// A friend's Book row actions (social v2a, contract §3; layout B, icon column right): Want to read above the UiPulseHeart
// pill (`LikeButton`), centred on cover or avatar; 24 px column without a heart, 56 px around the pulse pill, `min-h` of
// the cover's height so the pair grows (24 + 4 + 44 px touch box). Rows with neither omit it; error line is the row's.
import type { SocialBook } from '~/data/socialShapes'
import { likeable } from '~/utils/likes'
import { wantState } from '~/utils/wantToRead'
import { useLibraryStore } from '~/stores/library'

const props = withDefaults(
  defineProps<{
    cover: 'sm' | 'md' | 'lg' | 'avatar'
    book?: SocialBook | null
    like?: { sessionId?: string | null; likes?: number; liked?: boolean } | null
    name?: string
    owner?: string
    title?: string
    wantTestid?: string
    likeTestid?: string
  }>(),
  { book: null, like: null, name: '', owner: undefined, title: '', wantTestid: 'feed.wantToRead', likeTestid: 'feed.like' },
)

const library = useLibraryStore()
const wants = computed(() => Boolean(props.book && wantState(props.book, library.entryForBook(props.book.id))))
const likes = computed(() => Boolean(props.like && likeable(props.like)))
const height = computed(() => ({ sm: 'min-h-[calc(var(--size-cover-sm)*1.5)]', md: 'min-h-[calc(var(--size-cover-md)*1.5)]', lg: 'min-h-[calc(var(--size-cover-lg)*1.5)]', avatar: 'min-h-[max(var(--size-avatar),var(--size-touch))]' })[props.cover])
// How far the bookmark's touch box reaches outward and down to the gap's midpoint (44 px total, or less where the row's
// padding is short: `--row-pad`, feed's 14 px gives an `sm` pair 18 px). The pulse heart is a real button from the
// midpoint down, so its own 44 px box and the bookmark's never overlap.
const pair = computed(() => wants.value && likes.value)
const reach = computed(
  () =>
    ({
      sm: '[--reach:min(calc(var(--size-touch)_-_var(--size-target)_-_var(--spacing-xs)_/_2),calc((var(--size-cover-sm)_*1.5_-_2_*var(--size-target)_-_var(--spacing-xs))_/_2_+var(--row-pad,_var(--spacing-sm))))]',
      md: '[--reach:calc(var(--size-touch)_-_var(--size-target)_-_var(--spacing-xs)_/_2)]',
      lg: '[--reach:calc(var(--size-touch)_-_var(--size-target)_-_var(--spacing-xs)_/_2)]',
      avatar: '[--reach:calc(var(--size-touch)_-_var(--size-target)_-_var(--spacing-xs)_/_2)]',
    })[props.cover],
)
</script>

<template>
  <!-- A column at least as tall as the cover, the pair in the middle 4 px apart; the bookmark's 44 px box reaches up
       outward and down to the midpoint of the gap, the pulse heart keeps its own 44 px touch box. -->
  <div
    v-if="wants || likes"
    class="flex shrink-0 flex-col items-center justify-center"
    :class="[height, reach, likes ? 'w-[56px]' : 'w-(--size-target)', pair && 'gap-y-xs']"
    data-testid="rowActions"
  >
    <div
      v-if="book"
      class="flex"
      :class="pair && '[--hit-up:var(--reach)] [--hit-down:calc(var(--spacing-xs)_/_2)]'"
    >
      <FriendsWantToReadButton
        :book="book"
        :testid="wantTestid"
      />
    </div>
    <div
      v-if="like"
      class="flex shrink-0"
    >
      <FriendsLikes
        :row="like"
        :name="name"
        :owner="owner"
        :title="title"
        :testid="likeTestid"
      />
    </div>
  </div>
</template>
