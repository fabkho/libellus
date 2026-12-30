<script setup lang="ts">
// The Profile (issue #78, the design round's direction D: B's place and hero
// over A's figures). The avatar in every tab's header opens it, pushed like a
// book page and lit by a cover: the favourite of the year in view (this
// year's under All). Under the hero, the year pills (All first, the default)
// and everything they scope: the four figures (the Pages line opens the reads
// without a page count), the ratings (a row opens the books rated so), the genres (a row opens the
// Library filtered by it, #168), the records and the authors read more than once. The chart follows the pills
// (WP-08, components/profile/Chart.vue): a column per year under All (it opens that year in review), the months or
// the weeks of the year otherwise (a bar opens that month's or week's books); the reading days (this year and All)
// and the years in review keep their own, the pills do not change them. A gear in the top bar opens
// Settings; the reading sections end with the legal line. Figures and covers, never sentences.
import { genreFiguresOf } from '~/data/enrich/genreFigures'
import type { GenreId } from '~/data/enrich/genres'
import { figuresOf, readingSinceOf, yearsOf } from '~/data/stats'
import { isoDay } from '~/utils/dates'
import { useGenresStore } from '~/stores/genres'
import { useLibraryStore } from '~/stores/library'
import { useLibraryViewStore } from '~/stores/libraryView'
import { useShelfStore } from '~/stores/shelf'
import { useStatsStore } from '~/stores/stats'

definePageMeta({ layout: 'tabs', screen: 'profile', pushed: true })

const { t } = useI18n()
const library = useLibraryStore()
const router = useRouter()
const stats = useStatsStore()
const bookGenres = useGenresStore()
const libraryView = useLibraryViewStore()
// Your shelf (#23): the owner's card, and nobody else's.
const shelf = useShelfStore()

useHead({ title: () => `${t('profile.title')} · ${t('app.name')}` })
// Loaded each time the page shows: opened afresh, or shown again from the
// router's cache of pages (then only `onActivated` runs).
let showing = false
function show() {
  if (showing) return
  showing = true
  void stats.load({ ifStale: true })
  void bookGenres.load({ ifStale: true })
  // The owner's published file, as before; a member's shelf is asked for when the card comes near (`ShelfRowCard`).
  void shelf.loadOwner()
  // The Library tells the page, before the record does, whether anything is finished (below).
  // The Library tells the page, before the record does, whether anything is finished (below); a member's
  // lists also refresh on show as before (the shelf card used to ask for them through `shelf.load`).
  if (shelf.source === 'member' || !library.loaded) void library.load({ ifStale: true })
}
onMounted(show)
onActivated(show)
onDeactivated(() => (showing = false))

const thisYear = Number(isoDay().slice(0, 4))
const reads = computed(() => stats.record?.reads ?? [])
const years = computed(() => yearsOf(reads.value))
// A year in review is one tap away (the year in view, or under All the latest): for the owner, its row is warmed on idle.
useShelfPreload(() => (stats.year === 'all' ? (years.value[0] ?? null) : stats.year))
const figures = computed(() => figuresOf(reads.value, stats.year))
// Its placeholders stand in only for a Library known to have genres (the device keeps them), so one without
// any (a new account) keeps its height when the record lands; a first visit opens the block when they come.
const genresShown = computed(() => (loading.value ? bookGenres.loaded && bookGenres.any : genreFigures.value.genres.length > 0))
const genreFigures = computed(() => genreFiguresOf(reads.value, stats.year, bookGenres.ofEntry))
const yearFigures = computed(() => years.value.map((y) => figuresOf(reads.value, y)))
const all = computed(() => figuresOf(reads.value, 'all'))
const finishedAny = computed(() => all.value.books > 0)
// Until the reading record has come (or could not), the page stands in its final shape with
// placeholders where the figures go, so nothing moves when they land (docs/MOTION.md, Loading).
// Each section that may turn out to have nothing to show is guessed present, the way a member
// who reads has it, and closes smoothly if it is not (UiReveal). A member whose Library (as
// this device holds it, stores/library.ts) has nothing finished gets no placeholders: her
// figures are the empty state, which stands in the first frame (below), so the legal line
// under it never moves when the record comes. A Library this device has not seen yet (a direct
// load of the Profile before anything else) is not guessed at: nothing stands under the hero
// until the Library or the record has answered (`undecided`, a moment), then the page arrives
// whole, in its final shape, and fades in.
const loading = computed(() => !stats.record && !stats.loadError)
const undecided = computed(() => loading.value && !library.loaded)
// The page fading in carries `data-moving` while it does, like a sheet rising and UiReveal: a flow waits for
// it (`untilStill`) and an accessibility scan never reads its colours half way.
const arriving = ref(false)
const libraryEmpty = computed(() => library.loaded && library.finished.length === 0)
const placeholders = computed(() => loading.value && !libraryEmpty.value)
// The empty state: the record's answer once it is in, until then (or offline, when it cannot
// come) the Library's.
const emptyShown = computed(() => (stats.record ? !finishedAny.value : libraryEmpty.value && (loading.value || stats.loadError === 'offline')))
const errorShown = computed(() => !stats.record && !!stats.loadError && !emptyShown.value)
const hasStats = computed(() => !!stats.record && finishedAny.value)
const daysShown = computed(() => (stats.year === 'all' || stats.year === thisYear) && !!stats.record?.daysSince)
const hasRecords = computed(() => !!(figures.value.longest || figures.value.shortest || figures.value.quickest || figures.value.slowest))
/** Books finished at least once (a re-read counts its Book once), as Library's Finished counts them. */
const booksRead = computed(() => new Set(reads.value.filter((r) => r.outcome === 'finished').map((r) => r.entryId)).size)
const since = computed(() => readingSinceOf(reads.value))
const light = computed(() => (stats.year === 'all' ? figuresOf(reads.value, thisYear).favourite ?? all.value.favourite : figures.value.favourite)?.book.coverColors ?? null)

// The sheet of a month's books, a star row's, the reads without a page count, a day's, an author's reads of
// the period in view, a genre's or the ones not rated yet (#12, #16, #15, #14); open again on Back from a book
// opened in it.
const { sheet, shown, open: sheetOpen, restore } = useProfileSheet()
const { title: sheetTitle, reads: sheetReads, withYear: sheetWithYear } = useStatsSheet(shown, () => reads.value, () => stats.record?.days ?? [], bookGenres.ofEntry)

// A day of the reading days that was read: the reads it was read in (the very ones its dot stands for).
function pickDay(day: string) {
  sheet.value = { kind: 'day', day }
}
function pickStars(star: number) {
  sheet.value = { kind: 'stars', year: stats.year, star }
}
// The Pages line: the reads of the year in view whose Book has no page count (a row opens its book page, where
// the count can be set).
function pickPagesMissing() {
  sheet.value = { kind: 'pagesMissing', year: stats.year }
}
// A genre's row opens that genre's reads (#16), and the sheet keeps the old way on: "Show in Library" opens
// the Library's Finished list filtered by it (and by the year in view).
function pickGenre(genre: GenreId) {
  sheet.value = { kind: 'genre', year: stats.year, genre }
}
function showGenreInLibrary() {
  const s = shown.value
  if (s?.kind !== 'genre') return
  libraryView.showGenre('finished', s.genre, s.year === 'all' ? null : String(s.year))
  void navigateTo('/library')
}
// An author's row opens her reads of the period in view (#12).
function pickAuthor(name: string) {
  sheet.value = { kind: 'author', year: stats.year, name }
}
// The Average's "N not rated yet" and the Ratings' "N not yet": the reads not rated yet (#14, #15).
function pickUnrated() {
  sheet.value = { kind: 'unrated', year: stats.year }
}

// The Profile belongs to whatever tab it was opened from: back by history when there is one.
function back() {
  if (window.history.state?.back) router.back()
  else void navigateTo('/')
}

// Her photo (#156): the hero's avatar opens it. Settings has its own Photo row and sheet.
const photo = useTemplateRef<{ start: () => void }>('photo')
// Her name: the hero's name opens it. Settings has its own Name row and sheet.
const naming = ref(false)
</script>

<template>
  <div
    class="relative min-h-dvh"
    data-testid="profile"
  >
    <UiAmbient :colors="light" />
    <UiTopBar
      :back-label="t('profile.back')"
      back-testid="profile.back"
      @back="back"
    >
      <template #trailing>
        <UiRoundButton
          icon="gear"
          :label="t('settings.title')"
          data-testid="profile.settings"
          @click="navigateTo('/profile/settings')"
        />
      </template>
    </UiTopBar>

    <ProfileHero
      :since="since"
      :read="booksRead"
      :reading="stats.record?.reading ?? 0"
      :want="stats.record?.wantToRead ?? 0"
      :loading="loading"
      :expect-since="placeholders"
      @photo="photo?.start()"
      @name="naming = true"
    />

    <!-- No gaps between the blocks: each carries the space after it inside its room, so a block that closes takes its space along. -->
    <Transition
      name="decided"
      @before-enter="arriving = true"
      @after-enter="arriving = false"
      @enter-cancelled="arriving = false"
    >
      <div
        v-if="!undecided"
        class="relative flex flex-col px-screen pt-xl"
        :data-moving="arriving || undefined"
      >
        <UiReveal :show="placeholders || hasStats">
          <div
            class="flex flex-col pb-xl"
            :aria-busy="loading || undefined"
          >
            <div class="flex flex-col gap-md">
              <ProfileYearPills
                v-model="stats.year"
                :years="years"
                :loading="loading"
              />
              <ProfileFigures
                :figures="loading ? null : figures"
                @pages-missing="pickPagesMissing"
                @unrated="pickUnrated"
              />
            </div>

            <!-- The chart follows the year pills: a column per year under All (a year opens its review), the months or weeks of the year otherwise (stepping the months moves the pill). -->
            <ProfileChart
              v-model="stats.chart"
              v-model:year="stats.year"
              class="pt-xl"
              :reads="reads"
              :loading="loading"
              @pick="(s) => (sheet = s)"
              @open-year="(y) => router.push(`/profile/${y}`)"
            />

            <UiReveal :show="loading || daysShown">
              <ProfileDays
                class="pt-xl"
                :days="stats.record?.days ?? null"
                :since="stats.record?.daysSince ?? null"
                @pick="pickDay"
              />
            </UiReveal>
            <UiReveal :show="loading || figures.rated > 0">
              <ProfileRatings
                class="pt-xl"
                :figures="loading ? null : figures"
                @pick="pickStars"
                @unrated="pickUnrated"
              />
            </UiReveal>
            <!-- Your shelf, the Profile's eye-catcher, right under the ratings: below the fold when the page opens, so its card is never seen before its Books are drawn. -->
            <ProfileShelf
              v-if="shelf.available"
              class="pt-xl"
            />
            <UiReveal :show="genresShown">
              <ProfileGenres
                class="pt-xl"
                :figures="loading ? null : genreFigures"
                @pick="pickGenre"
              />
            </UiReveal>
            <UiReveal :show="loading || hasRecords">
              <ProfileRecords
                class="pt-xl"
                :figures="loading ? null : figures"
              />
            </UiReveal>
            <UiReveal :show="loading || figures.authors.length > 0">
              <ProfileAuthors
                class="pt-xl"
                :figures="loading ? null : figures"
                @pick="pickAuthor"
              />
            </UiReveal>
            <!-- Your reviews (social v2a): lit cards in a sideways row, from her Library on the device; above the years in review. -->
            <ProfileReviews />
            <ProfileYearCards
              class="pt-xl"
              :years="loading ? null : yearFigures"
            />
          </div>
        </UiReveal>

        <UiReveal :show="emptyShown">
          <div
            class="flex flex-col items-center gap-xs py-lg text-center"
            data-testid="profile.empty"
          >
            <p class="book-title text-callout">
              {{ t('profile.empty.title') }}
            </p>
            <p class="text-subhead text-ink-muted">
              {{ t('profile.empty.text') }}
            </p>
          </div>
          <div class="pb-xl" />
        </UiReveal>

        <UiReveal :show="errorShown">
          <div
            class="flex flex-col items-center gap-md py-lg text-center"
            data-testid="profile.loadError"
          >
            <p class="text-subhead text-ink-muted">
              {{ stats.loadError === 'offline' ? t('profile.offline') : t('profile.loadError') }}
            </p>
            <UiButton
              v-if="stats.loadError !== 'offline'"
              tone="secondary"
              size="md"
              data-testid="profile.retry"
              @click="stats.load()"
            >
              {{ t('profile.retry') }}
            </UiButton>
          </div>
          <div class="pb-xl" />
        </UiReveal>

        <!-- Nothing finished yet: no figures to stand under, so her shelf (its empty line) stands here. -->
        <ProfileShelf
          v-if="shelf.available && !(placeholders || hasStats)"
          class="mb-xl"
        />

        <ProfileLegal />
      </div>
    </Transition>

    <ProfileReadsSheet
      v-model:open="sheetOpen"
      :restore="restore"
      :title="sheetTitle"
      :reads="sheetReads"
      :with-year="sheetWithYear"
      :quick-rate="shown?.kind === 'unrated'"
      :quick-total="shown?.kind === 'pagesMissing'"
    >
      <!-- A genre's sheet keeps the old way into the Library one tap away (#16). -->
      <template
        v-if="shown?.kind === 'genre'"
        #foot
      >
        <div class="flex justify-end pt-xs">
          <UiButton
            tone="plain"
            size="sm"
            class="-mr-sm"
            data-testid="profile.genreInLibrary"
            @click="showGenreInLibrary"
          >
            {{ t('genre.stats.inLibrary') }}<UiIcon
              name="chevron"
              :size="15"
            />
          </UiButton>
        </div>
      </template>
    </ProfileReadsSheet>
    <ProfilePhoto ref="photo" />
    <ShellNameSheet v-model:open="naming" />
  </div>
</template>

<style scoped>
/* The page under the hero arrives whole once the Library or the record has answered: opacity only, so nothing moves. */
.decided-enter-active {
  transition: opacity var(--duration-standard) var(--ease-standard);
}
.decided-enter-from {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .decided-enter-active {
    transition: opacity var(--duration-quick) linear;
  }
}
</style>
