<script setup lang="ts">
// Another member's Following/Followers list, one UiSheet reused (social follow graph, F4): PersonRow grammar,
// self non-link, row closes then routes, F1 store pages 30 with Show more/sentinel, states. Props memberId, list, name.
// Test ids: member.followSheet(.close/.title/.list/.empty/.loading/.loadMore/.loadError/.retry/.offline/.unavailable/.actionError), member.followRow.*.
import { clothOf } from '#layers/ui/app/utils/cloth'
import type { FollowsList, MemberFollow } from '~/data/socialShapes'
import { useMemberProfileStore } from '~/stores/memberProfile'
import { useSessionStore } from '~/stores/session'
import { useSocialStore } from '~/stores/social'
import { followListRowActions, type MemberAction } from '~/utils/people'

type RowChange = Partial<Pick<MemberFollow, 'following' | 'requested' | 'followsYou'>>

const open = defineModel<boolean>('open', { required: true })
const props = withDefaults(defineProps<{ memberId: string; list: FollowsList; name?: string }>(), { name: '' })

const { t } = useI18n()
const router = useRouter()
const online = useOnline()
const social = useSocialStore()
const members = useMemberProfileStore()
const session = useSessionStore()

const viewerId = computed(() => session.member?.id ?? null)
const view = computed(() => members.viewOf(props.memberId))
const state = computed(() => view.value.followLists[props.list])

const displayName = computed(() => props.name.trim())
const title = computed(() => t(`member.followsTitle.${props.list}`))
const emptyText = computed(() =>
  t(props.list === 'following' ? 'member.followList.emptyFollowing' : 'member.followList.emptyFollowers'),
)
const profileUsable = computed(() => {
  const p = view.value.profile
  return !!p && p.visible && p.sections.follows && !!p.follows
})

/** What the last Follow answered / a MemberSheet action changed, shown at once over the row payload. */
const answered = reactive(new Map<string, RowChange>())
/** Rows a block removed here; the next list leaves them out anyway. */
const removed = reactive(new Set<string>())
/** Follow requests or withdrawals on their way, by row id. */
const pending = reactive(new Set<string>())
/** Rows held while the store's pages are dropped and read again after a relation change. */
const holding = ref<MemberFollow[] | null>(null)
const actionFailed = ref(false)

/** `sheetMember` / relation for the nested FriendsMemberSheet; focus returns to the row's ⋯ (UiSheet). */
const memberSheetOpen = ref(false)
const sheetMember = ref<MemberFollow | null>(null)
const sheetRelation = ref({ following: false, follower: false })

/** A row tapped for `/friends/<id>`: closed first, then routed once the sheet state is off. */
const pendingOpen = ref<string | null>(null)

const rows = computed<MemberFollow[]>(() => {
  const held = holding.value ?? state.value.items
  return held
    .filter((row) => !removed.has(row.id))
    .map((row) => {
      const change = answered.get(row.id)
      return change ? { ...row, ...change } : row
    })
})

const denied = computed(() => state.value.denied || (!profileUsable.value && !state.value.loaded && !state.value.loading))
const offlineEmpty = computed(() => !rows.value.length && !state.value.loading && !online.value)
const firstError = computed(
  () => !!state.value.error && (state.value.error !== 'offline' || online.value) && !rows.value.length,
)
const moreError = computed(
  () => !!state.value.error && (state.value.error !== 'offline' || online.value) && rows.value.length > 0,
)
const initialLoading = computed(
  () => !denied.value && !rows.value.length && !state.value.error && !state.value.loaded && (state.value.loading || online.value),
)

// Like a placeholder cover, give the same person the same tint in either list.
const avatarTints = [
  'var(--color-highlight-sage)',
  'var(--color-highlight-sky)',
  'var(--color-highlight-lamp)',
  'var(--color-highlight-rose)',
  'color-mix(in srgb, var(--color-highlight-rose), var(--color-highlight-sky))',
  'color-mix(in srgb, var(--color-highlight-sage), var(--color-highlight-sky))',
]

const nameOf = (row: MemberFollow) => row.name?.trim() || t('member.someone')
const actionsOf = (row: MemberFollow) => followListRowActions(row, viewerId.value)

function resetLocal() {
  answered.clear()
  removed.clear()
  pending.clear()
  holding.value = null
  actionFailed.value = false
  memberSheetOpen.value = false
  sheetMember.value = null
  pendingOpen.value = null
}

function startLoad() {
  social.clearError('follow')
  void members.loadFollows(props.memberId, props.list)
}

watch(
  () => [props.memberId, props.list] as const,
  () => {
    resetLocal()
    if (props.open) startLoad()
  },
)

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      resetLocal()
      startLoad()
      return
    }
    memberSheetOpen.value = false
    sheetMember.value = null
    const id = pendingOpen.value
    if (!id) return
    pendingOpen.value = null
    await nextTick()
    await router.push(`/friends/${id}`)
  },
  { immediate: true },
)

watch(online, (now) => {
  if (!now || !props.open) return
  if (!state.value.loaded && !state.value.loading && !state.value.denied && profileUsable.value) startLoad()
})

// --------------------------------------------------------------------- pagination

function loadMore() {
  if (!online.value || !state.value.next || state.value.more || state.value.loading) return
  social.clearError('follow')
  void members.loadMoreFollows(props.memberId, props.list)
}

const end = useTemplateRef<HTMLElement>('end')
useMoreWhenNear(
  end,
  () =>
    [
      props.open,
      props.memberId,
      props.list,
      state.value.items.length,
      state.value.next,
      state.value.more,
      state.value.loading,
      online.value,
    ] as const,
  loadMore,
)

function retry() {
  if (!online.value) return
  if (state.value.items.length && state.value.next) void members.loadMoreFollows(props.memberId, props.list)
  else void members.loadFollows(props.memberId, props.list, { again: true })
}

// ------------------------------------------------------------------- row actions

function follow(row: MemberFollow) {
  if (!online.value || pending.has(row.id)) return
  pending.add(row.id)
  actionFailed.value = false
  social.clearError('follow')
  holding.value = rows.value
  const memberId = props.memberId
  const list = props.list
  void social.follow(row.id).then(async (result) => {
    pending.delete(row.id)
    if (result.error) {
      holding.value = null
      actionFailed.value = true
      return
    }
    const stateNow = result.data
    answered.set(row.id, { following: stateNow === 'following', requested: stateNow === 'requested' })
    await members.loadFollows(memberId, list, { again: true })
    if (props.memberId !== memberId || props.list !== list) return
    holding.value = null
    const now = view.value.followLists[list]
    if (now.loaded && !now.error && !now.loading) answered.delete(row.id)
  })
}

function openMemberSheet(row: MemberFollow) {
  const actions = actionsOf(row)
  if (!actions.more) return
  sheetMember.value = row
  sheetRelation.value = actions.relation
  memberSheetOpen.value = true
}

async function memberChanged(action: MemberAction) {
  const row = sheetMember.value
  if (!row) return
  const memberId = props.memberId
  const list = props.list
  const snapshot = rows.value
  if (action === 'block') removed.add(row.id)
  else if (action === 'unfollow') answered.set(row.id, { following: false, requested: false })
  else if (action === 'remove') answered.set(row.id, { followsYou: false })
  holding.value = action === 'block' ? snapshot.filter((item) => item.id !== row.id) : snapshot
  await Promise.all([
    members.load(memberId),
    members.loadFollows(memberId, list, { again: true }),
  ])
  if (props.memberId === memberId && props.list === list) {
    holding.value = null
    const now = view.value.followLists[list]
    if (now.loaded && !now.error && !now.loading) answered.delete(row.id)
  }
}

function chooseRow(row: MemberFollow) {
  if (actionsOf(row).self) return
  pendingOpen.value = row.id
  open.value = false
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    :title="title"
    header-mode="fixed"
    testid="member.followSheet"
  >
    <template #title>
      {{ title }}
      <span
        v-if="displayName"
        class="subtitle mt-xs block truncate text-caption font-regular text-ink-muted"
        data-testid="member.followSheet.title"
      >{{ displayName }}</span>
    </template>

    <div class="follow-list flex flex-col gap-sm pb-inset">
      <!-- Refused (her Follows switch went off, or the profile closed): quiet, not a dead list. -->
      <FriendsNote
        v-if="denied"
        :text="t('member.followList.unavailable')"
        data-testid="member.followSheet.unavailable"
      />

      <!-- Opened offline with nothing held. -->
      <FriendsNote
        v-else-if="offlineEmpty"
        :text="t('member.offline')"
        data-testid="member.followSheet.offline"
      />

      <!-- First page failed: quiet line and Try again, sheet stays. -->
      <FriendsNote
        v-else-if="firstError"
        :text="t('member.followList.loadError')"
        data-testid="member.followSheet.loadError"
      >
        <UiButton
          tone="secondary"
          size="md"
          :offline="!online"
          data-testid="member.followSheet.retry"
          @click="retry"
        >
          {{ t('member.retry') }}
        </UiButton>
      </FriendsNote>

      <!-- First page on its way: placeholder people rows. -->
      <div
        v-else-if="initialLoading"
        class="flex flex-col"
        aria-busy="true"
        data-testid="member.followSheet.loading"
      >
        <FriendsRowPlaceholder
          v-for="i in 6"
          :key="i"
          kind="person"
          :wave="i * 0.08"
        />
      </div>

      <template v-else-if="rows.length">
        <ul
          class="flex flex-col"
          role="list"
          data-testid="member.followSheet.list"
        >
          <li
            v-for="row in rows"
            :key="row.id"
            class="flex min-h-(--size-row) items-center gap-sm border-hairline not-first:border-t"
            :style="{ '--avatar-tint': avatarTints[clothOf(row.id) - 1] }"
            role="listitem"
            data-testid="member.followRow"
          >
            <NuxtLink
              v-if="!actionsOf(row).self"
              :to="`/friends/${row.id}`"
              class="flex min-h-(--size-touch) min-w-0 flex-1 items-center gap-ms active:opacity-70"
              data-testid="member.followRowMember"
              @click.prevent="chooseRow(row)"
            >
              <FriendsAvatar :card="row" />
              <span class="min-w-0 flex-1 truncate text-body">{{ nameOf(row) }}</span>
            </NuxtLink>
            <span
              v-else
              class="flex min-h-(--size-touch) min-w-0 flex-1 items-center gap-ms"
              data-testid="member.followRowMember"
            >
              <FriendsAvatar :card="row" />
              <span class="min-w-0 flex-1 truncate text-body">{{ nameOf(row) }}</span>
            </span>

            <UiButton
              v-if="actionsOf(row).face === 'offer'"
              tone="quiet"
              size="sm"
              class="follow"
              :disabled="pending.has(row.id)"
              :offline="!online"
              data-testid="member.followRowFollow"
              @click="follow(row)"
            >
              {{ t('member.followList.follow') }}
            </UiButton>
            <span
              v-else-if="actionsOf(row).face === 'requested'"
              class="shrink-0 text-caption text-ink-muted"
              data-testid="member.followRowRequested"
            >{{ t('member.requested') }}</span>
            <span
              v-else-if="actionsOf(row).face === 'following'"
              class="shrink-0 text-caption text-ink-muted"
              data-testid="member.followRowFollowing"
            >{{ t('member.following') }}</span>
            <span
              v-else
              class="shrink-0 text-caption text-ink-muted"
              data-testid="member.followRowYou"
            >{{ t('member.followList.you') }}</span>

            <button
              v-if="actionsOf(row).more"
              type="button"
              class="more flex size-(--size-touch) shrink-0 items-center justify-center text-ink-faint active:text-ink"
              :aria-label="t('member.followList.moreLabel', { name: nameOf(row) })"
              data-testid="member.followRowMore"
              @click="openMemberSheet(row)"
            >
              <UiIcon
                name="more"
                :size="22"
              />
            </button>
          </li>
        </ul>

        <div
          v-if="state.more"
          class="flex flex-col"
          aria-busy="true"
          data-testid="member.followSheet.loadingMore"
        >
          <FriendsRowPlaceholder
            v-for="i in 2"
            :key="i"
            kind="person"
            :wave="i * 0.1"
          />
        </div>

        <p
          v-if="actionFailed && online"
          class="px-xs text-footnote text-error"
          role="alert"
          data-testid="member.followSheet.actionError"
        >
          {{ t('people.error') }}
        </p>

        <FriendsNote
          v-if="moreError"
          :text="t('member.followList.loadError')"
          data-testid="member.followSheet.loadError"
        >
          <UiButton
            tone="secondary"
            size="md"
            :offline="!online"
            data-testid="member.followSheet.retry"
            @click="retry"
          >
            {{ t('member.retry') }}
          </UiButton>
        </FriendsNote>

        <FriendsNote
          v-if="!online"
          :text="t('member.offline')"
          data-testid="member.followSheet.offline"
        />

        <div
          ref="end"
          class="h-px"
          aria-hidden="true"
        />
        <UiButton
          v-if="state.next"
          tone="secondary"
          size="md"
          class="mx-auto"
          :disabled="!online || state.more || state.loading"
          data-testid="member.followSheet.loadMore"
          @click="loadMore"
        >
          {{ t('member.followList.showMore') }}
        </UiButton>
      </template>

      <FriendsNote
        v-else-if="state.loaded"
        :text="emptyText"
        data-testid="member.followSheet.empty"
      />
    </div>
  </UiSheet>

  <FriendsMemberSheet
    v-if="sheetMember"
    v-model:open="memberSheetOpen"
    :member="sheetMember"
    :following="sheetRelation.following"
    :follower="sheetRelation.follower"
    @changed="memberChanged"
  />
</template>

<style scoped>
.subtitle {
  line-height: calc(var(--text-caption--line-height) - var(--stroke-rule));
}

.follow-list {
  --size-row: calc(var(--size-touch) + var(--spacing-inset));
  --size-avatar: calc(var(--size-button-sm) + var(--spacing-xxs));
}

.follow-list :deep([data-member-avatar]) {
  --avatar-fs: var(--text-caption);
  font-family: var(--font-sans);
  color: color-mix(in srgb, var(--color-ink) 70%, var(--avatar-tint));
  background-color: color-mix(in srgb, var(--avatar-tint) 17%, transparent);
}

.follow {
  height: auto;
  min-height: var(--size-button-sm);
  padding-inline: var(--spacing-inset);
}

.more {
  margin-right: calc(-1 * (var(--spacing-sm) + var(--stroke-rule)));
}
</style>

<style>
/* UiSheet teleports the fixed header. Keep its native grabber, close control and scrolling body. */
[data-testid='member.followSheet'][data-header-mode='fixed'][role='dialog'] {
  max-height: min(85dvh, calc(var(--sheet-room, 100dvh) - var(--bar-top) - var(--spacing-sm)));
  box-shadow: var(--shadow-sheet), inset 0 var(--stroke-rule) var(--color-hairline-strong);
}

[data-testid='member.followSheet.header'] {
  padding-top: calc(var(--spacing-ml) + var(--spacing-sm));
  padding-bottom: var(--spacing-xxs);
  background: transparent;
}

[data-testid='member.followSheet.header'] > span:first-child {
  top: calc(var(--spacing-bar) - var(--stroke-rule));
}

[data-testid='member.followSheet.header'] > .rule,
[data-testid='member.followSheet.sheetTitle'] + :empty {
  display: none;
}

[data-testid='member.followSheet.sheetTitle'] {
  order: -1;
  margin-inline-end: var(--size-touch);
  font-size: var(--text-title);
  font-weight: var(--text-title--font-weight);
  line-height: var(--text-title--line-height);
  letter-spacing: var(--text-title--letter-spacing);
  overflow-wrap: anywhere;
  text-align: start;
  white-space: normal;
}

[data-testid='member.followSheet.close'] {
  position: absolute;
  top: calc(var(--stroke-rule) - var(--spacing-sm));
  right: calc(-1 * var(--spacing-xs));
}

[data-testid='member.followSheet.close'] .round {
  width: var(--size-button-sm);
  height: var(--size-button-sm);
  background-color: var(--color-fill-strong);
  box-shadow: none;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}

[data-testid='member.followSheet.close'] svg {
  width: var(--spacing-sheet-card);
  height: var(--spacing-sheet-card);
}
</style>
