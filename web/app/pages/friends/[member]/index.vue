<script setup lang="ts">
// A member's profile (social v1, U4; docs/proposals/social-v1.md D 21/B 7): dead/blocked quiet line,
// private not followed lock + Ask to follow/Requested, or visible hero + Profile blocks by her
// switches. Never her reading days/progress/account row. Read on every show online only; Manual opens nothing.
import { friendMemberShelfBookSheet, memberShelfFromFinished } from '~/data/memberShelf'
import { memberLogView } from '~/data/memberProgress'
import type { FollowsList, MemberFinished } from '~/data/socialShapes'
import { figuresOf, yearsOf } from '~/data/stats'
import { isoDay } from '~/utils/dates'
import { figuresWithRatings, libraryLine, memberBlocks } from '~/utils/memberProfile'
import { bothReadKey, useMemberProfileStore } from '~/stores/memberProfile'
import { prefetchBothReadReel } from '~/utils/bothReadReel'
import { useProfileLinksStore } from '~/stores/profileLinks'

definePageMeta({
  layout: 'tabs',
  screen: 'member',
  pushed: true,
  validate: (route) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(route.params.member)),
})

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const members = useMemberProfileStore()
// Her profile links (WP-22): what she shows to the signed-in member, read with her profile.
const profileLinks = useProfileLinksStore()
const memberLinks = computed(() => profileLinks.forMember(id.value))
const online = useOnline()
const { count } = useFigures()

const id = computed(() => String(route.params.member))
const view = computed(() => members.viewOf(id.value))
const card = computed(() => view.value.profile?.member ?? null)
const name = computed(() => card.value?.name?.trim() || t('member.someone'))
/** The profile as the caller may see it, or null (a private account she does not follow, nobody, not known yet). */
const open = computed(() => {
  const p = view.value.profile
  return p && p.visible ? p : null
})
const closed = computed(() => (view.value.profile && !view.value.profile.visible ? view.value.profile : null))
const missing = computed(() => view.value.loaded && !view.value.profile)

useHead({ title: () => `${card.value ? name.value : t('member.someone')} · ${t('app.name')}` })

// Her follow graph: one sheet reused for Following and Followers, opened from the hero counts row.
const followsOpen = ref(false)
const followsList = ref<FollowsList>('following')
/** The count that opened the follow sheet: focus goes back there once the sheet has gone. */
const followsOpener = ref<FollowsList | null>(null)
function openFollows(list: FollowsList) {
  followsList.value = list
  followsOpener.value = list
  followsOpen.value = true
}

// Loaded each time the page shows: opened afresh, shown again from the router's cache of pages (then only
// `onActivated` runs), or opened on another member.
let showing = false
function show() {
  if (showing) return
  showing = true
  void members.load(id.value)
  void profileLinks.loadFor(id.value)
}
onMounted(show)
onActivated(show)
onDeactivated(() => (showing = false))
watch(id, () => {
  followsOpen.value = false
  followsOpener.value = null
  followsList.value = 'following'
  void members.load(id.value)
  void profileLinks.loadFor(id.value)
})
watch(
  () => !!open.value,
  (shown) => {
    if (!shown) {
      followsOpen.value = false
      followsOpener.value = null
    }
  },
)
onDeactivated(() => (followsOpen.value = false))
// Back online while the page is open: a Requested or Follow it shows, or figures it missed, may be old.
watch(online, (now) => {
  if (!now || !showing) return
  void members.load(id.value)
  void profileLinks.loadFor(id.value)
  void readShelfRows()
})
// Her shelf's row (below) draws the first page of her finished history, not the twelve her profile carries: asked
// once her profile says her *Finished* switch is on (the same gate the Stack has: who may see her is its answer),
// kept for the session by the store. `immediate`: opened from a feed card her switch never changes here.
let readingShelf = false
async function readShelfRows() {
  if (readingShelf || useAppConfig().regal !== true || !open.value?.sections.finished) return
  readingShelf = true
  try {
    await members.loadShelf(id.value)
  } finally {
    readingShelf = false
  }
}
watch(() => open.value?.sections.finished, (finished) => finished && void readShelfRows(), { immediate: true })

// ------------------------------------------------------------------ her reading, in figures
const thisYear = Number(isoDay().slice(0, 4))
const record = computed(() => view.value.record)
const reads = computed(() => record.value?.reads ?? [])
const loading = computed(() => !record.value && view.value.recordLoading)
/** Her figures are switched on but could not be read: said, so it does not look as if she has none. */
const recordFailed = computed(() => !!view.value.recordError && !record.value && !!open.value?.sections.year && !!open.value.sections.finished)
const blocks = computed(() => (open.value ? memberBlocks(open.value, record.value, loading.value) : null))
// Reading this week: the store asks for her log with her profile while Progress is on; the section shows only
// once rows moved in the window, never while loading, failed, refused or empty.
const logView = computed(() => memberLogView(view.value.log.rows, isoDay()))
const logShown = computed(() => !!blocks.value?.readingLog && !view.value.log.loading && !view.value.log.error && logView.value.hasActivity)
const years = computed(() => yearsOf(reads.value))
const year = computed({
  get: () => view.value.year,
  set: (value) => members.setYear(id.value, value),
})
const figures = computed(() => figuresWithRatings(figuresOf(reads.value, year.value), open.value?.sections.ratings ?? true))
const all = computed(() => figuresOf(reads.value, 'all'))
const yearFigures = computed(() => years.value.map((y) => figuresOf(reads.value, y)))
const hasRecords = computed(() => !!(figures.value.longest || figures.value.shortest || figures.value.quickest || figures.value.slowest))
const light = computed(() => (year.value === 'all' ? (figuresOf(reads.value, thisYear).favourite ?? all.value.favourite) : figures.value.favourite)?.book.coverColors ?? null)
// The chart's mode and weeks' window (WP-08; the year is the pills'), kept with the rest of her view while the member opens a book from a bar's sheet.
const chart = computed({
  get: () => view.value.chart,
  set: (value) => members.setChart(id.value, value),
})

const library = computed(() => {
  const p = open.value
  return p ? libraryLine(p.counts, (marks) => t('member.library', marks), count) : null
})
// You both read, loaded with her profile (the store); an extra section, so no error line: hidden until it has Books.
const bothRead = computed(() => view.value.bothRead[bothReadKey(null)] ?? [])
/** Her answer is on its way and she has finished something (so there may be Books you both read): the section holds its box. */
const bothReadPending = computed(() => view.value.bothReadLoading && !bothRead.value.length && open.value?.counts.read !== 0)
const bothReadShown = computed(() => bothRead.value.length > 0 || bothReadPending.value)
// Regal's chunk (the reel, and its still for the fallbacks) starts coming as the page opens, not when the section is drawn.
prefetchBothReadReel(useAppConfig().regal === true)
const wantAll = computed(() => view.value.want ?? open.value?.want ?? [])
/**
/**
 * Her row's Books (wave E): the **first page of her finished history**, newest first — `member_finished`'s hundred
 * (`SHELF_PAGE`, stores/memberProfile.ts `loadShelf`), not the newest twelve her profile carries. Only where she
 * shows her *Finished* (the database sends none otherwise, so the row is not there for her either), and in a build
 * with Regal (`appConfig.regal`, regal.config.ts): without it there is no shelf to draw or open.
 *
 * Nothing until that page lands: not her profile's twelve either. Twelve drawn first and the hundred handed on after
 * them is two documents in sequence, and Regal keys a document by its identity (`memorySource`) — the second is not an
 * append to the first but a new Library, so the row's scene, its scroll and a Book mid-gesture are torn down and built
 * again under the finger. So the row is built once, from the first page, and never replaced (the section is gated on
 * these rows: while the page is on its way the row is simply not there yet).
 */
const shelfRows = computed(() => {
  if (useAppConfig().regal !== true || !open.value?.sections.finished) return []
  return view.value.shelf.items
})
/**
 * How many Books her shelf holds in all — the figure beside the row's eyebrow, which her profile knows even where it
 * carries only the newest twelve (`counts.read`), so the row's glance and the count agree.
 */
const shelfTotal = computed(() => open.value?.counts.read ?? shelfRows.value.length)
// The covers' hosts and the page's origin, exactly as her shelf page asks for them (`pages/friends/[member]/shelf.vue`):
// the hosts direct, as this screen asked before own covers, our stored copies made absolute against the origin.
const covers = { ...useCoverHosts(), proxy: false }
const origin = useRequestURL().origin
/** The rows her row's document was built from, so a redraw of her profile does not rebuild the same Library. */
let builtFrom: readonly MemberFinished[] | null = null
let built: ReturnType<typeof memberShelfFromFinished> | null = null
/**
 * Her row's library document, built on the device (never fetched, her own Library is not on this device): built once
 * from whichever list wins, and handed on unchanged while that list stands. The profile is read again on every visit
 * to her page, and a fresh object per render would be a fresh Library to Regal: a reload of the row's scene, its
 * scroll and its gesture state mid-interaction.
 */
const shelfLibrary = computed(() => {
  const rows = shelfRows.value
  if (!rows.length) return null
  if (rows !== builtFrom) {
    builtFrom = rows
    built = memberShelfFromFinished(rows, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', covers, origin })
  }
  return built
})

/** Verified Book addresses from her visible finished records; Manual/unverified Books stay unreachable. */
const shelfBookSheet = computed(() => friendMemberShelfBookSheet(shelfRows.value))

// ------------------------------------------------------------------ sheets
// A month's books, a star row's, an author's reads of the period, the reads without a page count or the ones
// not rated yet, as on the Profile (#12, #15, #14); the whole Want to read; all her finished Books.
const { sheet, shown, open: sheetOpen, restore } = useProfileSheet()
const wantOpen = ref(false)
const finishedOpen = ref(false)
const { title: sheetTitle, reads: sheetReads, withYear: sheetWithYear } = useStatsSheet(shown, () => reads.value)
function pickStars(star: number) {
  sheet.value = { kind: 'stars', year: year.value, star }
}
// An author's row opens her reads of the period in view (#12).
function pickAuthor(name: string) {
  sheet.value = { kind: 'author', year: year.value, name }
}
// The Average's "N not rated yet" and the Ratings' "N not yet": her reads not rated yet (#14, #15); the figures
// carry no such line for a caller she hides her ratings from (utils/memberProfile.ts).
function pickUnrated() {
  sheet.value = { kind: 'unrated', year: year.value }
}
// The Pages line: her reads of the period without a page count.
function pickPagesMissing() {
  sheet.value = { kind: 'pagesMissing', year: year.value }
}

// ------------------------------------------------------------------ actions
const canFollow = computed(() => !!open.value && !open.value.private && open.value.state === 'none')
const requested = computed(() => closed.value?.state === 'requested')
const failed = computed(() => !!view.value.failed && view.value.failed !== 'offline')

// What an action did, said in the one polite status the page keeps: Ask to follow becomes Requested and
// Follow leaves, so neither says it by itself (a11y).
const said = ref('')
watch(id, () => (said.value = ''))
const hero = useTemplateRef<{ focus: () => void }>('hero')
async function follow() {
  const wasOpen = !!open.value
  if (!(await members.follow(id.value))) return
  if (wasOpen) {
    // The Follow button is gone: focus goes to her name, where the page begins.
    said.value = t('member.following')
    await nextTick()
    hero.value?.focus()
  } else said.value = t('member.requested')
}
async function withdraw() {
  if (await members.withdraw(id.value)) said.value = t('member.withdrawn')
}

// ⋯: the member sheet (Unfollow · Remove as follower · Block). Once one went through, reload the profile:
// Unfollow brings back Follow (or the private card), Block leaves nobody; scroll to the hero so its new
// Follow/Requested shows (smoothly, instantly with Reduce Motion).
const moreOpen = ref(false)
function more() {
  moreOpen.value = true
}
function changed() {
  void members.load(id.value)
  void profileLinks.loadFor(id.value)
}
const modalShown = useModalShown()
// The count buttons are tapped on phones, where a tap does not always focus them: return focus explicitly once
// the follow sheet (and any member sheet over it) has left.
watch(modalShown, async (shown) => {
  if (shown) return
  const opened = followsOpener.value
  if (!opened) return
  followsOpener.value = null
  await nextTick()
  const testid = opened === 'following' ? 'member.followingCount' : 'member.followersCount'
  document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)?.focus({ preventScroll: true })
})
function scrollToHero() {
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
}
/**
 * Scrolls to the hero once the member sheet has gone. Not before: the page is locked while the sheet is on screen,
 * and the sheet steps back off its own history entry when it closes (useBackDismiss, the UI base's), whose popstate
 * the browser answers by putting the page back where it was. So it waits for that popstate (or, when none comes,
 * a moment) and then scrolls.
 */
function scrollAfterSheet() {
  let stepped = false
  const onPop = () => (stepped = true)
  window.addEventListener('popstate', onPop)
  const scroll = () => {
    window.removeEventListener('popstate', onPop)
    requestAnimationFrame(scrollToHero)
  }
  const afterSheet = () => {
    if (stepped) return scroll()
    const settle = () => {
      window.removeEventListener('popstate', settle)
      clearTimeout(fallback)
      scroll()
    }
    const fallback = setTimeout(settle, 600)
    window.addEventListener('popstate', settle)
  }
  if (!modalShown.value) return afterSheet()
  const stop = watch(modalShown, (shown) => {
    if (shown) return
    stop()
    afterSheet()
  })
}
// What the hero shows of the relation: Unfollow, Remove as follower and Block each change it (the store follows the
// action at once), and the member sheet may be gone by then (the profile turned into a closed card), so the page
// watches the relation itself rather than the sheet's `changed`. Not the first answer for a member (`null` before).
const relation = computed(() => {
  if (!view.value.loaded) return null
  const p = view.value.profile
  return `${id.value}|${p ? `${p.state}|${p.visible}|${p.visible ? p.followsYou : ''}` : 'none'}`
})
watch(relation, (now, before) => {
  if (!now || !before || now.split('|')[0] !== before.split('|')[0]) return
  // Following or being accepted changes what she shows to this member.
  void profileLinks.loadFor(id.value)
  scrollAfterSheet()
})

// The round back: by history when there is one (the feed, People, a follow link), else to the feed.
function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/friends')
}
</script>

<template>
  <div
    class="relative min-h-dvh"
    data-testid="member"
  >
    <UiAmbient :colors="open ? light : null" />
    <UiTopBar
      :back-label="t('member.back')"
      back-testid="member.back"
      @back="back"
    >
      <template
        v-if="open"
        #trailing
      >
        <UiRoundButton
          icon="more"
          :label="t('member.moreLabel')"
          data-testid="member.more"
          @click="more"
        />
      </template>
    </UiTopBar>

    <p
      class="sr-only"
      role="status"
      data-testid="member.status"
    >
      {{ said }}
    </p>

    <!-- Nobody there: a dead link, or someone who blocked her. Nothing says why. -->
    <FriendsNote
      v-if="missing"
      heading
      :title="t('follow.missingTitle')"
      data-testid="member.missing"
    />

    <!-- Not read yet, and no copy: offline, or it failed. -->
    <FriendsNote
      v-else-if="view.error && !view.loaded"
      heading
      :text="view.error === 'offline' ? t('member.offline') : t('member.loadError')"
      data-testid="member.loadError"
    >
      <UiButton
        v-if="view.error !== 'offline'"
        tone="secondary"
        size="md"
        data-testid="member.retry"
        @click="members.load(id)"
      >
        {{ t('member.retry') }}
      </UiButton>
    </FriendsNote>

    <!-- The first answer on its way: her place is held, nothing moves when it comes. -->
    <section
      v-else-if="!view.loaded"
      class="relative flex flex-col items-center px-xl pt-sm"
      aria-busy="true"
      aria-hidden="true"
    >
      <!-- `data-member-avatar-stand-in`: where her avatar flies to while the page is not read yet (plugins/author-transition.client.ts). -->
      <span
        class="ring skeleton wave rounded-pill"
        data-member-avatar-stand-in
      />
      <span class="line title-line mt-md w-full"><span
        class="skeleton wave w-1/3"
        :style="{ '--wave': 0.05 }"
      /></span>
    </section>

    <!-- A private account she does not follow. -->
    <template v-else-if="closed && card">
      <FriendsMemberHero
        ref="hero"
        :card="card"
      >
        <span
          class="lock mt-md flex items-center justify-center rounded-pill bg-fill text-ink-muted"
          aria-hidden="true"
        >
          <UiIcon
            name="lock"
            :size="20"
          />
        </span>
        <p
          class="mt-md text-body font-medium"
          data-testid="member.private"
        >
          {{ t('member.privateTitle') }}
        </p>
        <p class="mt-xs text-body text-ink-muted">
          {{ t('member.privateText', { name }) }}
        </p>
      </FriendsMemberHero>
      <div class="relative flex flex-col gap-sm px-screen pt-lg pb-xl">
        <!-- One button for both: Ask to follow and Requested are the same control, so focus stays on it. -->
        <UiButton
          :tone="requested ? 'secondary' : 'primary'"
          block
          :offline="!online"
          :disabled="view.busy"
          :data-testid="requested ? 'member.requested' : 'member.ask'"
          @click="requested ? withdraw() : follow()"
        >
          {{ requested ? t('member.requested') : t('member.ask') }}
        </UiButton>
        <p
          v-if="requested"
          class="text-center text-footnote text-ink-faint"
        >
          {{ t('member.requestedHint') }}
        </p>
        <p
          v-if="failed"
          class="text-center text-footnote text-error"
          role="alert"
          data-testid="member.error"
        >
          {{ t('privacy.error') }}
        </p>
      </div>
    </template>

    <!-- A profile she may see. -->
    <template v-else-if="open && blocks">
      <FriendsMemberHero
        ref="hero"
        :card="open.member"
        :since="open.since"
        :library="library"
        :links="memberLinks"
        :follows="open.follows"
        :follows-on="blocks.follows"
        @open-follows="openFollows"
      />

      <div class="relative flex flex-col px-screen pt-lg">
        <div
          v-if="canFollow"
          class="flex flex-col gap-sm pb-xl"
        >
          <UiButton
            block
            :offline="!online"
            :disabled="view.busy"
            data-testid="member.follow"
            @click="follow"
          >
            {{ t('member.follow') }}
          </UiButton>
          <p
            v-if="failed"
            class="text-center text-footnote text-error"
            role="alert"
            data-testid="member.error"
          >
            {{ t('privacy.error') }}
          </p>
        </div>

        <!-- No gaps between the blocks: each carries the space after it, so one that is off takes its space along. -->
        <UiReveal :show="blocks.reading">
          <section
            class="flex flex-col gap-md pb-xl"
            data-testid="member.reading"
          >
            <h2 class="eyebrow">
              {{ t('member.reading') }}
            </h2>
            <FriendsMemberReadingAccordion
              v-if="blocks.progressCards"
              :reading="open.reading"
            />
            <FriendsMemberCovers
              v-else
              :books="open.reading.map((r) => r.book)"
              size="md"
              testid="member.readingBooks"
            />
          </section>
        </UiReveal>

        <UiReveal :show="logShown">
          <section
            class="flex flex-col gap-md pb-xl"
            data-testid="member.logSection"
          >
            <h2 class="eyebrow">
              {{ t('member.logTitle') }}
            </h2>
            <FriendsMemberReadingDays
              :key="id"
              :rows="view.log.rows"
              :today="isoDay()"
            />
          </section>
        </UiReveal>

        <UiReveal :show="blocks.want">
          <section
            class="flex flex-col gap-md pb-xl"
            data-testid="member.want"
          >
            <div class="flex h-(--size-button-sm) items-center justify-between gap-md">
              <h2 class="eyebrow">
                {{ t('member.want') }}
              </h2>
              <UiSeeAll
                v-if="blocks.wantAll"
                dialog
                :aria-label="t('member.seeAllLabel', { count: count(open.counts.want ?? 0), section: t('member.want') })"
                data-testid="member.wantAll"
                @click="wantOpen = true"
              >
                {{ t('member.wantAll', { count: count(open.counts.want ?? 0) }) }}
              </UiSeeAll>
            </div>
            <FriendsMemberCovers
              :books="open.want.map((w) => w.book)"
              size="sm"
              testid="member.wantBooks"
            />
          </section>
        </UiReveal>

        <!-- Potential buddy reads: worked out here from her Library and what this profile shows; nothing of its own is asked of the database (docs/parity.md). -->
        <FriendsBuddySuggestions
          :profile="open"
          :want="view.want"
          :record="record"
          :name="name"
        />

        <div
          v-if="recordFailed"
          class="flex flex-col items-center gap-sm pb-xl text-center"
          data-testid="member.recordError"
        >
          <p class="text-subhead text-ink-muted">
            {{ view.recordError === 'offline' ? t('member.offline') : t('member.loadError') }}
          </p>
          <UiButton
            v-if="view.recordError !== 'offline'"
            tone="secondary"
            size="md"
            data-testid="member.recordRetry"
            @click="members.load(id)"
          >
            {{ t('member.retry') }}
          </UiButton>
        </div>

        <!-- Her figures are off: the section has no grid to stand under, and stands where they would have been. -->
        <UiReveal
          v-if="!blocks.figures"
          :show="bothReadShown"
        >
          <FriendsBothRead
            class="pb-xl"
            :items="bothRead"
            :name="name"
            :member="card"
            :pending="bothReadPending"
            reel
          />
        </UiReveal>

        <UiReveal :show="blocks.figures">
          <div
            class="flex flex-col pb-xl"
            :aria-busy="loading || undefined"
          >
            <div class="flex flex-col gap-md">
              <ProfileYearPills
                v-model="year"
                :years="years"
                :loading="loading"
              />
              <ProfileFigures
                :figures="loading ? null : figures"
                @pages-missing="pickPagesMissing"
                @unrated="pickUnrated"
              />
            </div>

            <!-- Directly under the figures' grid, above the chart: the Books you both read (the same place wherever her figures are off, below). -->
            <UiReveal :show="bothReadShown">
              <FriendsBothRead
                class="pt-xl"
                :items="bothRead"
                :name="name"
                :member="card"
                :pending="bothReadPending"
                reel
              />
            </UiReveal>

            <!-- The chart follows her year pills (read-only as here): a column per year under All, her months or weeks otherwise; her Ratings switch decides on the Average. -->
            <ProfileChart
              v-model="chart"
              v-model:year="year"
              class="pt-xl"
              :reads="reads"
              :loading="loading"
              :ratings="open?.sections.ratings ?? true"
              @pick="(s) => (sheet = s)"
              @open-year="(y) => router.push(`/friends/${id}/${y}`)"
            />

            <UiReveal :show="blocks.ratings && (loading || figures.rated > 0)">
              <ProfileRatings
                class="pt-xl"
                :figures="loading ? null : figures"
                @pick="pickStars"
                @unrated="pickUnrated"
              />
            </UiReveal>
            <UiReveal :show="loading || hasRecords">
              <ProfileRecords
                class="pt-xl"
                foreign
                :figures="loading ? null : figures"
              />
            </UiReveal>
            <UiReveal :show="loading || figures.authors.length > 0">
              <ProfileAuthors
                class="pt-xl"
                foreign
                :name="card?.name?.trim() || undefined"
                :figures="loading ? null : figures"
                @pick="pickAuthor"
              />
            </UiReveal>
          </div>
        </UiReveal>

        <UiReveal :show="blocks.finished">
          <div class="pb-xl">
            <FriendsMemberFinished
              :items="open.finished"
              :name="name"
              :member-id="open.member.id"
              :all="blocks.finishedAll"
              @all="finishedOpen = true"
            />
          </div>
        </UiReveal>

        <!-- Her shelf (wave E): the Books she has finished, as Regal's row in a card — the same row as the Profile's own
             Your shelf (ShelfRowCard, drawn in place, a Book tapped breaks out), built here from the first page of her
             finished history (data/memberShelf.ts `memberShelfFromFinished`) and handed to the card, never fetched. Show
             all opens her shelf, the full-screen Stack. Only when she has finished something, and nothing when her
             *Finished* switch is off (her profile carries and its pages send no finished Book then). -->
        <UiReveal :show="shelfRows.length > 0">
          <section
            aria-labelledby="memberShelfTitle"
            class="flex flex-col gap-md pb-xl"
            data-testid="member.shelfSection"
          >
            <div class="flex h-(--size-button-sm) items-center justify-between gap-md">
              <h2
                id="memberShelfTitle"
                class="eyebrow"
              >
                {{ t('member.shelf') }}
                <span
                  class="figures ml-xs text-ink-faint"
                  data-testid="member.shelfCount"
                >{{ count(shelfTotal) }}</span>
              </h2>
              <UiSeeAll
                v-if="shelfRows.length"
                :to="`/friends/${id}/shelf`"
                :aria-label="t('member.shelfAllLabel', { name, count: count(shelfTotal) }, shelfTotal)"
                data-testid="member.shelfAll"
              >
                {{ t('shelf.card.all') }}
              </UiSeeAll>
            </div>
            <ShelfRowCard
              v-if="shelfLibrary"
              :limit="SHELF_ROW_LIMIT"
              :library="shelfLibrary"
              :label="t('shelf.card.rowLabel')"
              :book-sheet="shelfBookSheet"
              data-testid="member.shelfRow"
            />
          </section>
        </UiReveal>

        <UiReveal :show="blocks.yearCards">
          <div class="pb-xl">
            <ProfileYearCards
              :years="loading ? null : yearFigures"
              :base="`/friends/${id}`"
            />
          </div>
        </UiReveal>
      </div>
    </template>

    <FriendsMemberSheet
      v-if="open"
      v-model:open="moreOpen"
      :member="open.member"
      :following="open.state === 'following'"
      :follower="open.followsYou"
      @changed="changed"
    />
    <FriendsMemberFollowsSheet
      v-if="open"
      v-model:open="followsOpen"
      :member-id="id"
      :list="followsList"
      :name="name"
    />
    <FriendsMemberWantSheet
      v-model:open="wantOpen"
      :title="t('member.want')"
      :items="wantAll"
    />
    <FriendsMemberFinishedSheet
      v-if="open"
      v-model:open="finishedOpen"
      :title="t('member.finished')"
      :items="open.finished"
      :name="name"
      :member-id="open.member.id"
    />
    <ProfileReadsSheet
      v-model:open="sheetOpen"
      foreign
      :restore="restore"
      :title="sheetTitle"
      :reads="sheetReads"
      :with-year="sheetWithYear"
    />
  </div>
</template>

<style scoped>
/* The first answer's placeholders, at the sizes of what they stand for (the hero's ring and name). */
.ring {
  width: var(--size-cover-md);
  height: var(--size-cover-md);
}
.line {
  display: flex;
  align-items: center;
  justify-content: center;
}
.line > * {
  height: 62%;
}
.title-line {
  height: var(--text-title--line-height);
}
.lock {
  width: var(--size-touch);
  height: var(--size-touch);
}
</style>
