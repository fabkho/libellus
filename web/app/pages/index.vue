<script setup lang="ts">
// Home (D's home / home-empty): what matters now. The Books being read as large cards lit by their covers, each with a Finish shortcut; the year's tally ("Read in 2026: 3", opening that year's Books in a sheet); Want to read, a short row of covers; and, when there is one, the next Book in a series she has been reading (#167).
// A new member with no Books sees the empty state and the way to Search. Kept alive: coming back shows what was there and refreshes quietly behind it.
import { useLibraryStore } from '~/stores/library'
import { useFriendsBooksStore } from '~/stores/friendsBooks'
import { useSessionStore } from '~/stores/session'
import { useHomeReadingStatsStore } from '~/stores/homeReadingStats'
import { useReadingLayoutStore, type ReadingGalleryLayout } from '~/stores/readingLayout'
import type { LibraryEntry } from '~/data/library'
import DevBookPresentationToggle from '~/components/shell/DevBookPresentationToggle.vue'
import DevBookSheetSettleToggle from '~/components/shell/DevBookSheetSettleToggle.vue'
import { isoDay } from '~/utils/dates'

definePageMeta({ layout: 'tabs', screen: 'home', titleSize: 'title', dated: true, greeting: true, keepalive: true })

const { t } = useI18n()
const library = useLibraryStore()
const session = useSessionStore()
const statsStore = useHomeReadingStatsStore()
// The layout's clock (local midnight rollover), shared so the tally's yearly goal follows the same day.
const now = useState<Date>('greeting.now', () => new Date())
const today = computed(() => isoDay(now.value))
const yearlyGoal = computed(() => statsStore.statsFor(today.value)?.goalYearlyBooks ?? null)

// Buddy reads: the "Reading together" card (small, from her buddy list) and a Currently reading card's "..." menu, which loads the setup sheet only when pressed.
const togetherEntry = ref<LibraryEntry | null>(null)
const togetherMenu = ref(false)
/** The menu (and with it the setup sheet's chunk) is built when a "..." is first pressed, then kept. */
const togetherAsked = ref(false)
function togetherFor(entry: LibraryEntry) {
  togetherEntry.value = entry
  togetherAsked.value = true
  togetherMenu.value = true
}

// What the cards, the tally and Want to read show: held while a sheet is on screen
// (a Finish's card stays while the sheet falls away, then collapses) and while
// Home is in the background (a Start on the book page arrives when she is back).
const reading = useSettled(() => library.reading)
const cards = useReadingLayoutStore()
// The gallery only draws Accordion and Depth; `list` keeps the ordinary ReadingCard rows below.
const galleryLayout = computed<ReadingGalleryLayout>(() => (cards.layout === 'list' ? 'accordion' : cards.layout))
const wantToRead = useSettled(() => library.wantToRead)
const readInYear = useSettled(() => library.readInYear)
// Followed members who read, or want, the same Books (circle_reading / circle_want), by her Book's id.
const friendsBooks = useFriendsBooksStore()
const friendsReading = computed(() => friendsBooks.reading)
const friendsWant = computed(() => friendsBooks.want)

// The year's Books, in a sheet: the tally opens it (HomeTallySheet).
const tallyOpen = ref(false)
// Back from a Book opened from it, the sheet is open again as it was left (composables/useSheetRestore.ts).
const { restore: tallyRestore } = useSheetRestore({
  testid: 'homeTally',
  sheet: () => tallyOpen.value || null,
  reopen: () => (tallyOpen.value = true),
})
// For the owner, the sheet's row of that year is warmed on idle, so it opens with its Spines drawn.
useShelfPreload(() => library.readInYearOf)

const empty = computed(
  () => library.loaded && !library.reading.length && !library.wantToRead.length && !library.finished.length,
)

function load() {
  void library.load()
  void library.loadReadInYear()
}

// Coming back to Home asks again only for what has gone stale (stores/library.ts, `FRESH_MS`); Retry and a member change always ask.
onActivated(() => {
  void library.load({ ifStale: true })
  void library.loadReadInYear({ ifStale: true })
  // The store asks by itself when her lists arrive or change; coming back asks again once the answer is stale.
  void friendsBooks.load({ ifStale: true })
})
// Kept alive, so a member change (the lists reset) while it is not showing has
// to bring it back by itself.
watch(
  () => session.member?.id,
  (member) => member && load(),
)
</script>

<template>
  <div
    v-if="empty"
    class="flex flex-col gap-xl"
  >
    <HomeEmpty />
    <DevBookPresentationToggle />
    <DevBookSheetSettleToggle />
    <!-- Buddy read invitations wait for a new member too (a read starts from her Library, but she may be asked to join one). -->
    <HomeTogether />
    <!-- A new member who follows someone, or has a request, sees her friends here too; it shows nothing otherwise, and arrives last (UiReveal). -->
    <HomeFriends />
  </div>

  <div
    v-else-if="library.loaded"
    class="flex flex-col gap-lg"
  >
    <HomeInstallHint />
    <HomeImportOffer />
    <DevBookPresentationToggle />
    <DevBookSheetSettleToggle />

    <section data-testid="home.reading">
      <div
        class="flex h-(--size-touch) items-center justify-between"
        data-page-reveal-item
      >
        <h2 class="eyebrow">
          {{ t('home.reading') }}
        </h2>
        <!-- Nothing being read: the count would only say 0 above the line that says so. -->
        <span
          v-if="reading.length"
          class="eyebrow text-ink-faint"
          data-testid="home.readingCount"
        >{{ reading.length }}</span>
      </div>
      <LazyHomeReadingGallery
        v-if="cards.layout !== 'list' && reading.length > 1"
        :entries="reading"
        :layout="galleryLayout"
        :friends="friendsReading"
        @together="togetherFor"
      />
      <UiListMotion
        v-else
        class="flex flex-col gap-ms"
      >
        <ReadingCard
          v-for="(entry, index) in reading"
          :key="entry.id"
          :entry="entry"
          :eager="index < 3"
          :friends="friendsReading[entry.book.id]"
          read-together
          data-page-reveal-item
          @together="togetherFor"
        />
      </UiListMotion>
      <Transition name="after-leave">
        <p
          v-if="!reading.length"
          class="text-subhead text-ink-muted"
          data-testid="home.readingEmpty"
          data-page-reveal-item
        >
          {{ t('home.readingEmpty') }}
        </p>
      </Transition>
    </section>

    <!-- Buddy reads (W5): her active reads and the invitations that wait, read when Home is on screen; nothing with the switch off. -->
    <HomeTogether />

    <HomeTally
      :year="library.readInYearOf"
      :count="readInYear"
      :goal-books="yearlyGoal"
      @open="tallyOpen = true"
    />

    <HomeUpNext
      v-if="wantToRead.length"
      :entries="wantToRead"
      :friends="friendsWant"
    />
    <!-- Last, so its coming (after the lists) moves nothing under it (#167). -->
    <HomeNextInSeries />
    <!-- Last of all, for the same reason: it arrives after the lists and moves nothing above it. -->
    <HomeFriends />
    <HomeTallySheet
      v-model:open="tallyOpen"
      :year="library.readInYearOf"
      :restore="tallyRestore"
    />
    <LazyHomeTogetherMenu
      v-if="togetherAsked"
      v-model:open="togetherMenu"
      :entry="togetherEntry"
    />
  </div>

  <div
    v-else-if="library.loadError"
    class="px-lg pt-xxl text-center"
    data-testid="home.loadError"
  >
    <p class="text-subhead text-ink-muted">
      {{ t('home.loadError') }}
    </p>
    <UiButton
      tone="secondary"
      size="md"
      class="mt-md"
      data-testid="home.retry"
      @click="load"
    >
      {{ t('home.retry') }}
    </UiButton>
  </div>
</template>

<style scoped>
/* "Nothing being read" fades in once the last card has gone, not over it. */
.after-leave-enter-active {
  transition: opacity var(--duration-standard) var(--ease-standard) var(--duration-exit);
}
.after-leave-enter-from {
  opacity: 0;
}
</style>
