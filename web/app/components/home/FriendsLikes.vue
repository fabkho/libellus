<script setup lang="ts">
// Reads liked this week in Home's Your friends (social v2a §3): one quiet row per read, newest first above the card with avatars and sentence ("Anna and Ben liked your review of *Piranesi*", "… and 4 others liked …", "… liked that you finished …").
// Tap asks who (`open`, the read) → likers sheet; library decides wording if read no longer held; drawing only (Home reads stores/likes.ts).
// Props `items` (RecentLike[]); emits `open` with item; test ids `home.likes`, `home.like`.
import type { RecentLike } from '~/data/social'
import { useLibraryStore } from '~/stores/library'
import { friendsNameParts } from '~/utils/friendsNames'

const props = defineProps<{ items: readonly RecentLike[] }>()
defineEmits<{ open: [item: RecentLike] }>()

const { t } = useI18n()
const library = useLibraryStore()
const titleOf = (item: RecentLike) => shownBook(item.book, t('book.outsideCatalogue')).title
const nameOf = (card: { name: string | null }) => card.name?.trim() || t('member.someone')

/** What her Library says of the read: with a review or without; null when it does not hold that read any more. */
function reviewed(item: RecentLike): boolean | null {
  const read = library.entryForBook(item.book.id)?.latestSession
  return read?.id === item.session ? Boolean(read.review?.trim()) : null
}

const rows = computed(() =>
  props.items.map((item) => {
    const parts = friendsNameParts(item.likers.map(nameOf), Math.max(0, item.count - item.likers.length))
    const had = reviewed(item)
    return {
      item,
      names: t(`social.friends.names.${parts.key}`, parts.args, parts.count),
      keypath: had === null ? 'social.likes.read' : had ? 'social.likes.reviewed' : 'social.likes.finished',
    }
  }),
)
</script>

<template>
  <ul
    v-if="rows.length"
    class="flex flex-col"
    data-testid="home.likes"
  >
    <li
      v-for="row in rows"
      :key="row.item.session"
    >
      <button
        type="button"
        class="flex min-h-(--size-touch) w-full items-center gap-ms py-xs text-left"
        :aria-describedby="`likes-open-${row.item.session}`"
        data-testid="home.like"
        @click="$emit('open', row.item)"
      >
        <span
          class="flex shrink-0"
          aria-hidden="true"
        >
          <span
            v-for="liker in row.item.likers.slice(0, 3)"
            :key="liker.id"
            class="face"
          ><FriendsAvatar :card="liker" /></span>
        </span>
        <i18n-t
          :keypath="row.keypath"
          tag="span"
          scope="global"
          class="line-clamp-2 min-w-0 flex-1 text-caption text-ink-muted"
        >
          <template #names>
            {{ row.names }}
          </template>
          <template #title>
            <i class="book-title italic">{{ titleOf(row.item) }}</i>
          </template>
        </i18n-t>
        <UiIcon
          name="heart"
          :size="14"
          class="shrink-0 text-accent-ink"
        />
        <!-- The button's name is the sentence itself; this says what a tap does. -->
        <span
          :id="`likes-open-${row.item.session}`"
          class="sr-only"
        >{{ t('social.likes.open') }}</span>
      </button>
    </li>
  </ul>
</template>

<style scoped>
/* The faces overlap, each over the one before it. */
.face + .face {
  margin-left: calc(-1 * var(--spacing-sm));
}
</style>
