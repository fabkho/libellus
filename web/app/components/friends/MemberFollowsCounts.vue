<script setup lang="ts">
// The quiet follows counts under a member's Library line (social follow graph, F4): `{following} following · {followers} followers`.
// `counts`, `visible` and `follows` gate the row (none when closed, switch off, or old server); a count above zero is a 44 pt
// dialog button emitting `open(list)`, zero a quiet span. Test ids: `member.followsCounts`, `member.followingCount`, `member.followersCount`.
import type { FollowsList, MemberFollowCounts } from '~/data/socialShapes'
import { followCountSides, type FollowCountSide } from '~/utils/people'

const props = withDefaults(
  defineProps<{
    counts: MemberFollowCounts | null
    /** Her profile is visible to the caller (a closed card shows no row). */
    visible?: boolean
    /** Her *Follows* switch is on (the database sends null counts when it is off). */
    follows?: boolean
  }>(),
  { visible: true, follows: true },
)
const emit = defineEmits<{ open: [list: FollowsList] }>()

const { t } = useI18n()
const { count } = useFigures()

const sides = computed(() => followCountSides(props.counts, props.visible, props.follows))
const ordered = computed(() => (sides.value ? [sides.value.following, sides.value.followers] : []))
const testid = (side: FollowCountSide) => (side.list === 'following' ? 'member.followingCount' : 'member.followersCount')
const label = (side: FollowCountSide) =>
  side.list === 'following'
    ? t('member.followingCount', { count: count(side.count) })
    : t('member.followersCount', { count: count(side.count) })
const actionLabel = (side: FollowCountSide) =>
  side.list === 'following'
    ? t('member.followingCountLabel', { count: count(side.count) })
    : t('member.followersCountLabel', { count: count(side.count) })
</script>

<template>
  <p
    v-if="ordered.length"
    class="figures mt-xs flex flex-wrap items-center justify-center gap-x-xs text-meta text-ink-faint"
    data-testid="member.followsCounts"
  >
    <template
      v-for="(side, index) in ordered"
      :key="side.list"
    >
      <span
        v-if="index > 0"
        aria-hidden="true"
      >·</span>
      <button
        v-if="side.interactive"
        type="button"
        class="inline-flex min-h-(--size-touch) min-w-(--size-touch) items-center justify-center rounded-pill px-sm text-meta text-ink-muted active:text-ink"
        aria-haspopup="dialog"
        :aria-label="actionLabel(side)"
        :data-testid="testid(side)"
        @click="emit('open', side.list)"
      >
        {{ label(side) }}
      </button>
      <span
        v-else
        class="px-xs text-meta text-ink-faint"
        :data-testid="testid(side)"
      >{{ label(side) }}</span>
    </template>
  </p>
</template>
