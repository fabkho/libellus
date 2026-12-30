<script setup lang="ts">
// The feed (social v1, §C 14–20; the mocks' screens 2–4): what the people she follows did, newest
// first, under day eyebrows (Today, Yesterday, Monday, 3 Oct), thirty at a time and more as she
// scrolls near the end. Each entry is a FeedRow, three or more of one kind by one member and day a
// FeedBatch that opens its sheet. The People button at the top right opens People.
//
// One page, two ways to be reached (middleware/friends-tab.global.ts sets `pushed` for each visit):
// the Friends tab, on by default (Profile → Account → Friends tab): a tab page with the tab layout's
// header (the title, the avatar, People beside it as `headerAction`), kept alive with its own place
// like Home and Library. With the tab off, the pushed screen it was: its own top bar (Back, People)
// and large title, reached from Home's "Your friends" (Show more), the Profile's Friends row and a
// member's page, in the tab layout so what was under it stays alive.
//
// The device's copy shows at once and the load refreshes it; offline there is only the copy, under
// a line that says when it is from. Pull to refresh is the browser's own. Empty: following nobody
// (the follow link, Profile for now), or following people with nothing yet (quiet). A load that
// fails with nothing to show says so, with Try again.
import type { FeedRow } from '~/data/feed'
import { useBuddyInvitesStore } from '~/stores/buddyInvites'
import { useFeedStore } from '~/stores/feed'

definePageMeta({
  layout: 'tabs',
  screen: 'friends',
  tab: 'friends',
  headerAction: { icon: 'people', label: 'feed.peopleLabel', to: '/friends/people', testid: 'friends.people' },
})

type Batch = Extract<FeedRow, { type: 'batch' }>

const { t, locale } = useI18n()
const router = useRouter()
const pushed = computed(() => Boolean(useRoute().meta.pushed))
const feed = useFeedStore()
const online = useOnline()
const { label } = useFeedDay()
// Her buddy invitations (the small store): read when the page opens; their component is built the first time one waits, and stays for the sheet it holds.
const invites = useBuddyInvitesStore()
const inviteSeen = ref(false)
watch(() => invites.count, (count) => count > 0 && (inviteSeen.value = true), { immediate: true })
onMounted(() => void invites.load())

useHead({ title: () => `${t('feed.title')} · ${t('app.name')}` })

onMounted(() => void feed.refresh({ ifStale: true }))
// Her "You both read" asked for as her row comes into view (composables/useFriendWarm.ts).
useFriendLinksInView()
// Kept alive as a tab: coming back asks again (the first activation is the mount's, above).
let shown = false
onActivated(() => {
  if (shown) void feed.refresh({ ifStale: true })
  shown = true
})

// Pushed (the tab is off): reached from Home (Your friends ›), the Profile's Friends row and a member's page: back is to
// wherever she came from, scroll kept (as People's); Home only for a feed opened directly (utils/back.ts).
function back() {
  if (canGoBack(window.history.state)) router.back()
  else void navigateTo('/')
}

const offline = computed(() => (feed.offlineSince ? t('feed.offline', { time: copyTimeLabel(feed.offlineSince, new Date(), locale.value) }) : null))

function rowKey(row: FeedRow): string {
  return row.type === 'entry' ? row.entry.id : `${row.member.id}:${row.kind}:${row.day ?? ''}:${row.entries[0]?.id}`
}

// ------------------------------------------------------------------ a batch's sheet
// Kept after it closes, so the sheet's rows stay while it slides away; Back from a Book opened
// from it opens it again as it was left (composables/useSheetRestore.ts).
const batch = shallowRef<Batch | null>(null)
const batchDay = ref('')
const sheetOpen = ref(false)
// Following nobody: "Share your follow link" opens the link sheet right here (U1's).
const linkOpen = ref(false)
function openBatch(row: Batch, day: string) {
  batch.value = row
  batchDay.value = label(day)
  sheetOpen.value = true
}
const { restore } = useSheetRestore({
  testid: 'friendsBatch',
  sheet: () => (sheetOpen.value && batch.value ? { row: batch.value, day: batchDay.value } : null),
  reopen: (kept) => {
    batch.value = kept.row
    batchDay.value = kept.day
    sheetOpen.value = true
  },
})

// ------------------------------------------------------------------ more, near the end
// A mark after the last row; once it is within a screen of the view, the next page is asked for.
const end = useTemplateRef<HTMLElement>('end')
let observer: IntersectionObserver | null = null
function watchEnd() {
  observer?.disconnect()
  if (!end.value || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && void feed.loadMore(), { rootMargin: '100% 0px' })
  observer.observe(end.value)
}
onMounted(watchEnd)
onBeforeUnmount(() => observer?.disconnect())
// A page of rows that still leaves the mark in view must ask for the next one: observe it afresh. So must
// the connection coming back and the refresh it starts ending: `loadMore` does nothing offline or while that
// refresh runs, and an observer that has already reported the mark in view does not report it again.
watch(
  () => [feed.entries.length, feed.ended, feed.loadingMore, feed.loading, online.value] as const,
  async () => {
    await nextTick()
    watchEnd()
  },
)
</script>

<template>
  <div
    class="relative"
    :class="!pushed && '-mx-screen'"
    data-testid="friends"
  >
    <!-- As a tab the layout's main has the side margins already: the page keeps its own (as pushed) and steps out of them. -->
    <template v-if="pushed">
      <UiTopBar
        :back-label="t('member.back')"
        back-testid="friends.back"
        @back="back"
      >
        <template #trailing>
          <UiRoundButton
            icon="people"
            :label="t('feed.peopleLabel')"
            data-testid="friends.people"
            @click="navigateTo('/friends/people')"
          />
        </template>
      </UiTopBar>

      <header class="px-screen pt-bar">
        <h1
          class="text-large-title"
          data-testid="friends.title"
        >
          {{ t('feed.title') }}
        </h1>
      </header>
    </template>

    <!-- The copy this device holds, when it cannot ask for a newer one. -->
    <div role="status">
      <p
        v-if="offline"
        class="eyebrow px-screen pt-sm"
        data-testid="friends.offline"
      >
        {{ offline }}
      </p>
    </div>

    <!-- Buddy read invitations (W3): a lazy component, built the first time one waits and kept for the sheet it holds. -->
    <LazyTogetherInvitations
      v-if="inviteSeen"
      :load="false"
    />

    <div
      v-if="feed.days.length"
      class="px-screen pt-sm"
      data-testid="friends.list"
    >
      <section
        v-for="(day, dayIndex) in feed.days"
        :key="day.day"
        class="pt-md"
      >
        <h2
          class="eyebrow"
          data-testid="friends.day"
        >
          {{ label(day.day) }}
        </h2>
        <UiListMotion
          tag="ul"
          class="flex flex-col divide-y divide-hairline"
          :aria-label="label(day.day)"
        >
          <template
            v-for="(row, index) in day.rows"
            :key="rowKey(row)"
          >
            <FriendsFeedRow
              v-if="row.type === 'entry'"
              :entry="row.entry"
              testid="friends.entry"
              :eager="dayIndex === 0 && index < 4"
            />
            <FriendsFeedBatch
              v-else
              :batch="row"
              testid="friends.batch"
              :eager="dayIndex === 0 && index < 4"
              @open="openBatch(row, day.day)"
            />
          </template>
        </UiListMotion>
      </section>
      <div
        ref="end"
        class="h-px"
        aria-hidden="true"
      />
    </div>

    <!-- The first answer on its way: rows of a feed entry's height under a day's eyebrow, so nothing moves when it comes. -->
    <div
      v-else-if="(!feed.loaded && !feed.loadError) || feed.emptyUnknown"
      class="px-screen pt-sm"
      aria-busy="true"
      data-testid="friends.loading"
    >
      <section
        class="pt-md"
        aria-hidden="true"
      >
        <FriendsRowPlaceholder kind="day" />
        <FriendsRowPlaceholder
          v-for="i in 4"
          :key="i"
          kind="feed"
          :wave="i * 0.08"
        />
      </section>
    </div>

    <div
      v-else-if="feed.emptyState === 'nobody'"
      class="empty-in px-screen pt-lg"
      data-testid="friends.empty"
    >
      <UiEmptyState
        screen="friendsEmpty"
        :title="t('feed.emptyTitle')"
        :text="t('feed.empty')"
      >
        <template #art>
          <FriendsLampArt />
        </template>
        <UiButton
          class="self-center"
          data-testid="friends.emptyShare"
          @click="linkOpen = true"
        >
          {{ t('feed.emptyShare') }}
        </UiButton>
      </UiEmptyState>
    </div>

    <div
      v-else-if="feed.emptyState === 'quiet'"
      class="empty-in px-screen pt-lg"
      data-testid="friends.quiet"
    >
      <UiEmptyState
        screen="friendsQuiet"
        :title="t('feed.quietTitle')"
        :text="t('feed.quiet')"
      />
    </div>

    <div
      v-else-if="feed.loadError"
      class="px-lg pt-xxl text-center"
      data-testid="friends.loadError"
    >
      <!-- Offline it says so, with no button to press: it reads again on its own once back (stores/feed.ts). -->
      <p class="text-subhead text-ink-muted">
        {{ feed.loadError === 'offline' ? t('feed.loadOffline') : t('feed.loadError') }}
      </p>
      <UiButton
        v-if="feed.loadError !== 'offline'"
        tone="secondary"
        size="md"
        class="mt-md"
        :disabled="!online"
        data-testid="friends.retry"
        @click="feed.refresh()"
      >
        {{ t('feed.retry') }}
      </UiButton>
    </div>

    <FriendsBatchSheet
      v-if="batch"
      v-model:open="sheetOpen"
      :batch="batch"
      :day-label="batchDay"
      :restore="restore"
    />
    <FriendsLinkSheet v-model:open="linkOpen" />
  </div>
</template>

<style scoped>
/* Decided before the first frame, shown with a fade (no move, so nothing jumps): Reduce Motion cuts it. */
.empty-in {
  animation: empty-in 0.4s ease-out both;
}
@keyframes empty-in {
  from { opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .empty-in {
    animation: none;
  }
}
</style>
