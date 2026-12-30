<script setup lang="ts">
// The signed-in shell: the page's header with the avatar, the page, D's
// floating tab bar, and the search overlay that opens over all of it. A phone
// layout first; on a wide screen the same layout sits in a centred column.
//
// Each tab page names its header in its page meta:
//   definePageMeta({ layout: 'tabs', screen: 'home', titleSize: 'title', dated: true, greeting: true })
// `screen` is the test-ID prefix and the copy key (`<screen>.title`). `tab: 'friends'` marks a page that is
// a tab only while its setting is on (middleware/friends-tab.global.ts decides `pushed` for each visit).
// A pushed screen (`pushed: true`, the book page) draws its own top bar over
// its cover's light instead of the header, edge to edge; the tab bar and
// search stay, so search works from every page (the bar steps away while any
// page scrolls down, ShellTabBar / useHideOnScroll). Pushed screens live in this
// layout too, so going to one and back keeps the tab pages alive.
//
// The top scroll edge: the installed app draws under a transparent status bar
// (viewport-fit=cover), so what scrolls up there runs under the clock. A thin
// veil of the room colour keeps the clock legible: solid behind the status bar,
// fading out `ms` below it — no blur, and nothing under a pushed screen's top
// bar (its round buttons stand on their own). Where there is no status bar to
// clear (a browser tab, the installed Android app: the inset is 0) it is only
// that short fade at the top edge. It shows only once something has scrolled
// under it (a book's light at the top of its page stays clear) and never takes
// a tap (#62: the blurred band reaching under the top bar read too heavy).
//
// `main`, with the header in it, is the page (`data-flight="page"`): what fades when a
// cover flies into a book page and back (ShellBookFlight, docs/MOTION.md).
import PageReveal from '~/components/shell/PageReveal.vue'
import { useFeatureIntro } from '~/composables/useFeatureIntro'
import { featureIntroActionTarget, featureIntroCopy, homeFeatureIntroOrder, type FeatureIntroId } from '~/copy/featureIntro'
import { useLibraryStore } from '~/stores/library'
import { useManualStore } from '~/stores/manual'
import { useReadingStore } from '~/stores/reading'
import { useSearchStore } from '~/stores/search'
import { useSessionStore } from '~/stores/session'
import { featureIntroEligible, nextFeatureIntro } from '~/utils/featureIntro'
import { LAUNCH_PROGRESS, LAUNCH_SEARCH } from '~/utils/launch'
import { provideBookDetail } from '~/composables/useBookDetail'

const { t, locale } = useI18n()
const route = useRoute()
const session = useSessionStore()
const library = useLibraryStore()
const manual = useManualStore()
const reading = useReadingStore()
const search = useSearchStore()
// The shell's Book detail sheet (composables/useBookDetail.ts, components/book/DetailSheet.vue): provided to every
// Book link in the shell; the lazy sheet itself is mounted outside the page slot, alongside the other sheets, only
// when it opens (the `component` is loaded on its first open/prewarm, never with the shell). The owner rollout gate
// and layer/history live in the controller and the base UiSheet.
const bookDetail = provideBookDetail()
const {
  component: bookSheetComponent,
  request: bookSheetRequest,
  open: bookSheetOpen,
  updateOpen: onBookSheetOpen,
  afterLeave: onBookSheetAfterLeave,
  replaceKey: onBookSheetReplaceKey,
} = bookDetail
// The shortcuts' addresses (`/?search=1`, `/?progress=1`) and a share that found no Book (composables/useLaunch.ts).
useLaunch()
// The owner's shell: her Profile is one tap away, so its shelf row is warmed on idle (nobody else's shell does anything).
useShelfPreload()
// What's new sheet state (composables/useWhatsNew.ts): manual only from Settings · What's new. Its open state
// stays a safety guard so the feature intro never shares the screen with it.
const whatsNew = useWhatsNew()
// The search palette and the sheets are mounted lazily on their first open (Lazy* below), once and for the session: the
// first render of Home fetches none of them, and once opened a closed sheet stays mounted for its leave and next open.
const searchMounted = useMountedOnce(() => search.isOpen)
const addMounted = useMountedOnce(() => library.adding)
const manualMounted = useMountedOnce(() => manual.isOpen)
const startMounted = useMountedOnce(() => reading.starting)
const finishMounted = useMountedOnce(() => reading.finishing)
const progressMounted = useMountedOnce(() => reading.progressing)
const abandonMounted = useMountedOnce(() => reading.abandoning)
const whatsNewMounted = useMountedOnce(() => whatsNew.open.value)
const screen = computed(() => String(route.meta.screen ?? 'home'))
const pushed = computed(() => Boolean(route.meta.pushed))
// The one-time feature intros (copy/featureIntro.ts, composables/useFeatureIntro.ts): shown once per intro id for this
// member and device on Home, once the session and Home's Library are ready, only for a fully set up member (at least
// one Book in her Library) whose account is at least a day old, not over a launch shortcut (route query) and never
// while What's new (manual only, from Settings) or any other sheet is on screen. Home's intros queue in release order
// (the reading-stats intro first, then Customization): only the first unseen one opens, and a dismissal or action
// holds the rest until the next launch so two sheets never chain in one visit. A new intro id is unseen once even
// where an older intro id is already set. A missing or invalid account date fails closed.
const featureIntro = useFeatureIntro()
const modalShown = useModalShown()
const introOpen = ref(false)
const introOpening = ref(false)
const introMounted = ref(false)
const introChecked = ref(false)
const memberId = computed(() => session.member?.id ?? null)
const hasBooks = computed(() => library.wantToRead.length + library.reading.length + library.finished.length > 0)
const activeIntroId = ref<FeatureIntroId | null>(null)
const introHandledFor = ref<string | null>(null)
const featureIntroDef = computed(() => (activeIntroId.value ? featureIntroCopy(t, activeIntroId.value) : null))
const onHome = computed(() => screen.value === 'home' && !pushed.value)
const launchQuiet = computed(() => Object.keys(route.query).length === 0)
// A launch shortcut (`/?search=1`, `/?progress=1`) strips its query at once (useLaunch); remember that it asked for
// something else until Home is visited again, so the intro never opens over the shortcut's own destination.
const launchShortcut = ref(route.query[LAUNCH_SEARCH] !== undefined || route.query[LAUNCH_PROGRESS] !== undefined)
watch(
  () => route.query,
  (query) => {
    if (query[LAUNCH_SEARCH] !== undefined || query[LAUNCH_PROGRESS] !== undefined) launchShortcut.value = true
  },
)
watch(onHome, (home) => {
  if (!home) launchShortcut.value = false
})
onMounted(async () => {
  await nextTick()
  introChecked.value = true
})
watch(
  [
    memberId,
    onHome,
    launchQuiet,
    launchShortcut,
    () => search.isOpen,
    () => library.loaded,
    hasBooks,
    () => whatsNew.open.value,
    () => modalShown.value,
    introChecked,
    introOpen,
    () => featureIntroEligible({ createdAt: session.member?.createdAt, hasBooks: hasBooks.value }),
  ],
  ([id, home, quiet, shortcut, searchOpen, loaded, anyBooks, whatsNewOpen, modal, checked, alreadyOpen, eligible]) => {
    if (alreadyOpen || introOpening.value || !checked || !id || !home || !quiet || shortcut || searchOpen || !loaded || !anyBooks || !eligible || whatsNewOpen || modal) return
    if (introHandledFor.value === id) return
    const next = nextFeatureIntro(
      homeFeatureIntroOrder.map((introId) => ({ id: introId, eligible })),
      (introId) => featureIntro.beenSeen(introId, id),
    )
    if (!next) return
    activeIntroId.value = next
    introMounted.value = true
    introOpening.value = true
    void nextTick(() => {
      introOpening.value = false
      if (activeIntroId.value === next) introOpen.value = true
    })
  },
  { immediate: true },
)
function dismissFeatureIntro() {
  if (!memberId.value) return
  if (activeIntroId.value) featureIntro.markSeen(activeIntroId.value, memberId.value)
  introHandledFor.value = memberId.value
  introOpen.value = false
}
function followFeatureIntro() {
  if (!activeIntroId.value) return
  const target = featureIntroActionTarget(activeIntroId.value)
  dismissFeatureIntro()
  void navigateTo(target)
}
// A tab's own button beside the avatar (`headerAction` in its page meta: the Friends tab's People).
const headerAction = computed(
  () => route.meta.headerAction as { icon: 'people'; label: string; to: string; testid: string } | undefined,
)
const titleSize = computed(() => (route.meta.titleSize === 'title' ? 'title' : 'large'))
// Home (`greeting: true`) is headed by a greeting for the time of day, not by its name.
const { now, greeting } = useGreeting()
const title = computed(() => (route.meta.greeting ? greeting.value : t(`${screen.value}.title`)))
const eyebrow = computed(() => (route.meta.dated ? t('home.today', dateParts(now.value, locale.value)) : undefined))

const scrolled = ref(false)
const measureScroll = () => (scrolled.value = window.scrollY > 0)
onMounted(() => {
  measureScroll()
  window.addEventListener('scroll', measureScroll, { passive: true })
})
onUnmounted(() => window.removeEventListener('scroll', measureScroll))
</script>

<template>
  <div class="safe-x mx-auto flex min-h-dvh w-full max-w-(--size-max-content) flex-col sm:border-x-(length:--stroke-hairline) sm:border-hairline">
    <!-- The header is in `main`, not above it: `main` stays at the top whichever page shows, so going
         back from a pushed screen (which has none) to a tab never moves it down by the header's height,
         which the browser counted as a layout shift of the whole page (Collections → Back: 0.12). A
         header of its own for each tab, for the same reason: Home's (with its date) is taller. -->
    <main
      class="clear-tab-bar flex-1"
      :class="!pushed && 'px-screen'"
      data-flight="page"
    >
      <PageReveal>
        <!-- The header is in `main`, not above it: `main` stays at the top whichever page shows, so going
             back from a pushed screen (which has none) to a tab never moves it down by the header's height,
             which the browser counted as a layout shift of the whole page (Collections → Back: 0.12). A
             header of its own for each tab, for the same reason: Home's (with its date) is taller. -->
        <ShellHeader
          v-if="!pushed"
          :key="screen"
          :screen="screen"
          :title="title"
          :size="titleSize"
          :eyebrow="eyebrow"
          class="-mx-screen pb-lg"
        >
          <template
            v-if="headerAction"
            #actions
          >
            <UiRoundButton
              :icon="headerAction.icon"
              :label="t(headerAction.label)"
              :data-testid="headerAction.testid"
              data-page-reveal-item
              @click="navigateTo(headerAction.to)"
            />
          </template>
          <template
            v-if="screen === 'home'"
            #below-title
          >
            <HomeReadingStats :now="now" />
          </template>
        </ShellHeader>
        <slot />
      </PageReveal>
    </main>

    <div
      class="scroll-edge pointer-events-none fixed inset-x-0 top-0 z-20"
      :class="scrolled ? 'opacity-100' : 'opacity-0'"
      aria-hidden="true"
      data-testid="shell.scrollEdge"
    />
    <ShellBookFlight />
    <ShellTabBar />
    <ShellImportStatus />
    <LazyShellSearchSurface v-if="searchMounted" />
    <LazyBookAddSheet v-if="addMounted" />
    <LazyBookManualSheet v-if="manualMounted" />
    <LazyBookStartSheet v-if="startMounted" />
    <LazyBookFinishSheet v-if="finishMounted" />
    <LazyBookProgressSheet v-if="progressMounted" />
    <LazyBookAbandonSheet v-if="abandonMounted" />
    <LazyShellWhatsNewSheet v-if="whatsNewMounted" />
    <LazyShellFeatureIntroSheet
      v-if="introMounted && memberId && featureIntroDef"
      v-model:open="introOpen"
      :intro="featureIntroDef"
      @dismiss="dismissFeatureIntro"
      @action="followFeatureIntro"
    />
    <component
      :is="bookSheetComponent"
      v-if="bookSheetComponent && bookSheetRequest"
      :request="bookSheetRequest"
      :open="bookSheetOpen"
      @update:open="onBookSheetOpen"
      @after-leave="onBookSheetAfterLeave"
      @replace-key="onBookSheetReplaceKey"
    />
  </div>
</template>

<style scoped>
/* Solid room colour behind the status bar's glyphs (the top inset), then a
   short fade to nothing; the page shows through it unblurred. */
.scroll-edge {
  height: calc(var(--safe-area-top) + var(--spacing-ms));
  background: linear-gradient(
    to bottom,
    var(--color-surface) var(--safe-area-top),
    color-mix(in srgb, var(--color-surface) 70%, transparent) calc(var(--safe-area-top) + var(--spacing-xs)),
    transparent
  );
  transition: opacity var(--duration-quick) var(--ease-standard);
}
</style>
