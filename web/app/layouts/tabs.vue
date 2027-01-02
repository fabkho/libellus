<script setup lang="ts">
// Signed-in shell: header with avatar, page, D's floating tab bar, search overlay; phone layout first, centred column on wide screens.
// Tab pages name header in page meta (`definePageMeta({ layout:'tabs', screen, titleSize, dated, greeting })`); `screen` is test-ID/copy prefix, `tab:'friends'` is tab only when setting on (friends-tab middleware); pushed screens draw own top bar edge to edge, keep tab bar/search, stay alive going back (search works from every page; bar steps away while page scrolls down).
// Edge-to-edge top: installed apps with `viewport-fit=cover` (Android's Chrome short-edges cutout opt-in) report the status bar as `env(safe-area-inset-top)`, and scrolled content runs under the system icons (clock, Wi-Fi, battery). The header's controls pad to `--bar-top` so they stay clear of them; no shared veil sits over the inset (a screen with a pinned bar under it, like Library's finished-year header, veils its own strip). `main` with header is `data-flight="page"` (what fades for cover flights; ShellBookFlight, docs/MOTION.md).
import PageReveal from '~/components/shell/PageReveal.vue'
import type SearchSurface from '~/components/shell/SearchSurface.vue'
import { useFeatureIntro } from '~/composables/useFeatureIntro'
import { featureIntroActionTarget, featureIntroCopy, featureIntroIds, homeFeatureIntroOrder, type FeatureIntroId } from '~/copy/featureIntro'
import { useLibraryStore } from '~/stores/library'
import { useManualStore } from '~/stores/manual'
import { useReadingStore } from '~/stores/reading'
import { useSearchStore } from '~/stores/search'
import { useSessionStore } from '~/stores/session'
import { featureIntroEligible, nextFeatureIntro } from '~/utils/featureIntro'
import { notificationsAllowed } from '~/utils/notificationsFlag'
import { LAUNCH_PROGRESS, LAUNCH_SEARCH } from '~/utils/launch'
import { provideBookDetail } from '~/composables/useBookDetail'
import { prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { keepPlace, type HeldPage } from '~/utils/tabPlaces'

const { t, locale } = useI18n()
const route = useRoute()
const session = useSessionStore()
const library = useLibraryStore()
const manual = useManualStore()
const reading = useReadingStore()
const search = useSearchStore()
const config = useRuntimeConfig().public as { notifications?: unknown; shelfOwnerId?: unknown }
// Shell's Book detail sheet (composables/useBookDetail.ts, components/book/DetailSheet.vue): provided to every Book link in shell; lazy sheet mounted outside page slot with other sheets, only when open (loaded on first open/prewarm, never with shell).
// Layer/history live in the controller and base UiSheet; every signed-in Book opens there.
const bookDetail = provideBookDetail()
const {
  component: bookSheetComponent,
  request: bookSheetRequest,
  open: bookSheetOpen,
  updateOpen: onBookSheetOpen,
  replaceKey: onBookSheetReplaceKey,
  paginate: onBookSheetPaginate,
  failure: bookFailure,
  retry: onBookRetry,
  dismissFailure: onBookDismissFailure,
} = bookDetail

// Keep one real tab bar. Page tabs wait for the Book to leave; Search takes focus in the tap.
const bookTabHost = shallowRef<HTMLElement | null>(null)
// The bar minimizes while the open Book sheet owns it (docs/MOTION.md, "Tab bar over a Book sheet").
// Shrinking waits two frames after the Teleport into the panel, so it runs on the hosted bar at rest;
// growing starts the moment the Book begins closing, landing full size before the bar leaves the panel.
const barMinimized = ref(false)
let barMinimizeFrame = 0
function cancelBarMinimizeFrame() {
  if (barMinimizeFrame) cancelAnimationFrame(barMinimizeFrame)
  barMinimizeFrame = 0
}
watch([bookSheetOpen, () => bookTabHost.value], ([open, host]) => {
  if (!open) {
    cancelBarMinimizeFrame()
    barMinimized.value = false
    return
  }
  if (!host || barMinimized.value || !import.meta.client) return
  cancelBarMinimizeFrame()
  if (prefersReducedMotion()) {
    barMinimized.value = true
    return
  }
  barMinimizeFrame = requestAnimationFrame(() => {
    barMinimizeFrame = requestAnimationFrame(() => {
      barMinimizeFrame = 0
      if (bookSheetOpen.value && bookTabHost.value) barMinimized.value = true
    })
  })
})
onBeforeUnmount(cancelBarMinimizeFrame)
const searchSurface = useTemplateRef<InstanceType<typeof SearchSurface>>('searchSurface')
const deferSearchBack = shallowRef(false)
const router = useRouter()

/** The page under a Book sheet keeps its scroll place when the sheet leaves (rows may give way while it closes). */
let sheetOriginPlace: number | null = null
let releaseSheetPlace: (() => void) | null = null
function releaseSheetScrollHold(): void {
  releaseSheetPlace?.()
  releaseSheetPlace = null
}
watch(bookSheetOpen, (open) => {
  if (!import.meta.client) return
  if (open) {
    releaseSheetScrollHold()
    if (sheetOriginPlace === null) sheetOriginPlace = Math.max(0, window.scrollY)
    return
  }
  if (sheetOriginPlace === null) return
  const place = { left: 0, top: sheetOriginPlace }
  sheetOriginPlace = null
  releaseSheetScrollHold()
  const page: HeldPage = {
    top: () => window.scrollY,
    scrollTo: (top) => window.scrollTo({ left: 0, top, behavior: 'instant' }),
    maxTop: () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
    onResize(changed) {
      const observer = new ResizeObserver(() => changed())
      observer.observe(document.body)
      return () => observer.disconnect()
    },
    onMember(took) {
      const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
      for (const event of events) window.addEventListener(event, took, { capture: true, passive: true })
      return () => {
        for (const event of events) window.removeEventListener(event, took, { capture: true })
      }
    },
  }
  releaseSheetPlace = keepPlace(place, page)
  if (page.top() < place.top - 2 && place.top <= page.maxTop()) page.scrollTo(place.top)
})
watch(() => route.fullPath, releaseSheetScrollHold)
onBeforeUnmount(releaseSheetScrollHold)
let pendingTab: string | null = null
function leaveBookForTab(tab: string) {
  if (!bookSheetOpen.value) return
  if (tab === 'search') {
    if (!searchSurface.value) return
    if (!search.isOpen) {
      deferSearchBack.value = true
      search.open()
    }
    searchSurface.value.focusFromBook()
  } else {
    pendingTab = tab
  }
  bookDetail.requestClose('tab')
  if (deferSearchBack.value) void registerSearchBack()
}
async function registerSearchBack() {
  // First flush closes Book; the base reconciles its address on the next tick.
  // Register only after that traversal starts, so Search can't reuse Book's marker.
  await nextTick()
  await nextTick()
  deferSearchBack.value = false
}
function onBookSheetAfterLeave() {
  bookTabHost.value = null
  bookDetail.afterLeave()
  const target = pendingTab
  pendingTab = null
  if (!target) return
  if (search.isOpen) search.close()
  if (route.path !== target) void router.push(target)
}
// The shortcuts' addresses (`/?search=1`, `/?progress=1`) and a share that found no Book (composables/useLaunch.ts).
useLaunch(bookDetail)
// The owner's shell: her Profile is one tap away, so its shelf row is warmed on idle (nobody else's shell does anything).
useShelfPreload()
// What's new sheet state (composables/useWhatsNew.ts): manual only from Settings · What's new. Its open state
// stays a safety guard so the feature intro never shares the screen with it.
const whatsNew = useWhatsNew()
// Warm the lazy Search surface when Book starts opening, without loading it on the initial route.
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
// One-time feature intros (copy/featureIntro.ts, composables/useFeatureIntro.ts): once per intro id on Home after session/Library ready, only for fully set-up member (>=1 Book) with account >=1 day old, not over launch shortcut, never while What's new or another sheet shows.
// Home's intros queue in release order; only first unseen opens and dismissal/action holds rest until next launch (no chained sheets). New intro id is unseen even with older ids set; missing/invalid account date fails closed.
const featureIntro = useFeatureIntro()
const modalShown = useModalShown()
const introOpen = ref(false)
const introOpening = ref(false)
const introMounted = ref(false)
const introChecked = ref(false)
const memberId = computed(() => session.member?.id ?? null)
const hasBooks = computed(() => library.wantToRead.length + library.reading.length + library.finished.length > 0)
const introBaseEligible = computed(() => featureIntroEligible({ createdAt: session.member?.createdAt, hasBooks: hasBooks.value }))
const activeIntroId = ref<FeatureIntroId | null>(null)
const introHandledFor = ref<string | null>(null)
const featureIntroDef = computed(() => (activeIntroId.value ? featureIntroCopy(t, activeIntroId.value) : null))
const notificationsIntroAllowed = computed(() => notificationsAllowed(config.notifications, memberId.value, config.shelfOwnerId))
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
    () => introBaseEligible.value,
    () => notificationsIntroAllowed.value,
  ],
  ([id, home, quiet, shortcut, searchOpen, loaded, anyBooks, whatsNewOpen, modal, checked, alreadyOpen, eligible, notificationsAllowedNow]) => {
    if (alreadyOpen || introOpening.value || !checked || !id || !home || !quiet || shortcut || searchOpen || !loaded || !anyBooks || !eligible || whatsNewOpen || modal) return
    if (introHandledFor.value === id) return
    const next = nextFeatureIntro(
      homeFeatureIntroOrder.map((introId) => ({
        id: introId,
        eligible: introId === featureIntroIds.notifications ? eligible && notificationsAllowedNow : eligible,
      })),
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

    <ShellBookFlight />
    <Teleport
      :to="bookTabHost ?? 'body'"
      :disabled="!bookTabHost"
    >
      <ShellTabBar
        :over-book="!!bookTabHost"
        :minimized="barMinimized"
        :search-pending="!!bookTabHost && !searchSurface"
        @leave-book="leaveBookForTab"
      />
    </Teleport>
    <ShellImportStatus />
    <LazyShellSearchSurface
      v-if="searchMounted || bookSheetRequest"
      ref="searchSurface"
      :ready-for-book="!!bookSheetRequest"
      :defer-back="deferSearchBack"
    />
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
      @tab-host="bookTabHost = $event"
      @after-leave="onBookSheetAfterLeave"
      @replace-key="onBookSheetReplaceKey"
      @paginate="onBookSheetPaginate"
    />
    <BookSheetFailure
      v-if="bookFailure"
      :failure="bookFailure"
      @retry="onBookRetry"
      @dismiss="onBookDismissFailure"
    />
  </div>
</template>
