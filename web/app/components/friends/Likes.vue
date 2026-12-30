<script setup lang="ts">
// The heart of one finished read, wired (social v2a): LikeButton with `likes`/`liked` and the store's tap
// (stores/likes.ts: result shows at once, database answer replaces it, refusal takes it back and says so). Nothing
// for a non-finished read of another or a Manual book. Error line role=alert (`errorLine`). Props: row, name, owner, title, testid.
import { useLikesStore } from '~/stores/likes'
import { likeable } from '~/utils/likes'

const props = withDefaults(
  defineProps<{ row: { sessionId?: string | null; likes?: number; liked?: boolean }; name: string; owner?: string; title: string; testid?: string }>(),
  { testid: 'feed.like' },
)

const likes = useLikesStore()
const online = useOnline()
const session = computed(() => (likeable(props.row) ? (props.row.sessionId ?? null) : null))
const shown = computed(() => (session.value ? likes.face(session.value, { likes: props.row.likes ?? 0, liked: props.row.liked ?? false }) : null))

function toggle() {
  if (session.value) void likes.toggle(session.value, { likes: props.row.likes ?? 0, liked: props.row.liked ?? false }, props.owner)
}
</script>

<template>
  <FriendsLikeButton
    v-if="session && shown"
    :count="shown.likes"
    :liked="shown.liked"
    :offline="!online"
    :busy="likes.busy[session]"
    :name="name"
    :title="title"
    :testid="testid"
    @toggle="toggle"
  />
</template>
