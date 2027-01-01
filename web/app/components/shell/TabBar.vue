<script setup lang="ts">
// D's floating tab bar: glass capsule of icons (Home, Library, Friends when on, Search) over content with no backing; Home/Library/Friends are pages, Search opens palette over current page (stores/search.ts) and capsule morphs into it (docs/MOTION.md "Search morph"; bar hides under veil while overlay flies its icon, then palette takes its place, useSearchChrome).
// Current tab full ink + lamp dot; labels for AT/tests; `data-morph` marks overlay measurement anchors and tabs kept out of Search icon's way.
// Slides away scrolling down and returns on short scroll up/top/end when page is long enough (useHideOnScroll; docs/MOTION.md "Tab bar away"); never during search/sheet/field, Reduce Motion, or focus in bar (search opening snaps it back first without transition).
import { useFriendsTabStore } from '~/stores/friendsTab'
import { useSearchStore } from '~/stores/search'
import { TABS, type Tab } from '~/utils/friendsTab'
import { withoutSlash } from '~/utils/signedOutRoute'
import { tabBarScale } from '~/utils/tabBar'
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'

const { t } = useI18n()
const route = useRoute()
const search = useSearchStore()
const chrome = useSearchChrome()
const modal = useModalShown()

const props = defineProps<{ overBook?: boolean; minimized?: boolean; searchPending?: boolean }>()
const emit = defineEmits<{ leaveBook: [target: string] }>()
const nav = useTemplateRef<HTMLElement>('nav')

// The nav stays inside the modal for focus and inert, but outside its moving clip for paint.
watchPostEffect(() => {
  const el = nav.value
  if (props.overBook && el?.isConnected && el.showPopover && !el.matches(':popover-open')) el.showPopover()
})

const { hidden: scrolledAway, reveal } = useHideOnScroll(() => !search.isOpen && chrome.value === 'tabs' && !modal.value)
/**
 * Whether the bar is out of the way, and whether it belongs where it is at once (`utils/tabBar.ts`).
 * Immersive screens (Your shelf, a Book's chapter of Notes, a buddy read's thread) draw it away from
 * the first frame instead of sliding it across the thread's composer (a flash of old chrome) when
 * entered from a tab; reloaded screens showed none of it (docs/MOTION.md, "Tab bar away").
 */
const bar = computed(() => props.overBook
  ? { away: false, still: true }
  : barOnScreen({ immersive: Boolean(route.meta.immersive), scrolledAway: scrolledAway.value, searchOpen: search.isOpen, morphing: chrome.value !== 'tabs' }),
)

// Home, Library and, while its setting is on (Profile → Account), Friends: the feed as a tab of its own.
// Search comes after them: it is an action, the bar's detached last place.
const friendsTab = useFriendsTabStore()
const shown = (tab: Tab) => friendsTab.tabs.some((visible) => visible.key === tab.key)

// Friends tab's slot keeps its place; turning it off narrows the capsule and pulls tabs inward.
// The surface is laid out at narrower width at once and scaled from old width about centre, so width moves by transform (`standard`) and the rest box stays the capsule's own (glass/edge/shadow/radii untouched). Reduce Motion: swap.
const surface = useTemplateRef<HTMLElement>('surface')
let surfaceWidth = 0
let surfaceMotion: Animation | null = null
watch(
  () => friendsTab.enabled,
  () => {
    surfaceWidth = surface.value?.offsetWidth ?? 0
  },
  { flush: 'pre' },
)
watch(
  () => friendsTab.enabled,
  () => {
    const next = surface.value?.offsetWidth ?? 0
    const from = surfaceWidth
    surfaceWidth = next
    surfaceMotion?.cancel()
    surfaceMotion = null
    if (!from || !next || from === next || prefersReducedMotion() || !surface.value) return
    surfaceMotion = surface.value.animate([{ transform: `scaleX(${from / next})` }, { transform: 'scaleX(1)' }], {
      duration: durationToken('standard'),
      easing: easingToken('standard'),
    })
  },
  { flush: 'post' },
)

// A reload or a link can leave the slash on (`/friends/`): the same tab.
const current = (to: string) => withoutSlash(route.path) === to
// Each tab keeps its place (utils/tabPlaces.ts): whatever leaves a tab page —
// a tab, a book, the search palette — notes how far down it was first, before
// the next page can change the scroll.
const router = useRouter()
const stopRemembering = router.beforeEach((_to, from) => tabPlaces.leave(from.path, window.scrollY, Boolean(from.meta.pushed)))
onUnmounted(stopRemembering)

/** The tab already showing, tapped again: back to its top, as iOS does. */
function tapped(event: MouseEvent, to: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (props.overBook) {
    event.preventDefault()
    emit('leaveBook', to)
    return
  }
  if (!current(to)) return
  event.preventDefault()
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
}
</script>

<template>
  <nav
    ref="nav"
    :popover="overBook ? 'manual' : undefined"
    :aria-label="t('shell.tabsLabel')"
    class="bar float-bottom fixed left-1/2 z-20 flex -translate-x-1/2 px-xs"
    :class="[!overBook && chrome === 'palette' && 'invisible', bar.away && 'away', bar.still && 'still', overBook && 'over-book', minimized && 'minimized', !friendsTab.enabled && 'no-friends']"
    :style="{ '--tab-bar-scale': tabBarScale(Boolean(minimized)) }"
    :data-away="bar.away || undefined"
    :data-minimized="minimized || undefined"
    data-testid="shell.tabs"
    @focusin="reveal"
  >
    <!-- The capsule's surface: the visual capsule and what the search morph measures, its own box
         at rest (full or three tabs wide) and scaled only while the Friends tab turns on or off. -->
    <span
      ref="surface"
      class="surface glass edge shadow-float rounded-pill"
      data-morph="capsule"
      aria-hidden="true"
    />
    <template
      v-for="tab in TABS"
      :key="tab.key"
    >
      <!-- Every tab keeps its 72 px slot; the Friends tab comes and goes inside its own under a fade,
           and the tab bar's translate moves the visible tabs to their places for the setting. -->
      <span class="slot">
        <Transition name="tab">
          <NuxtLink
            v-if="shown(tab)"
            data-morph="tab"
            :data-tab="tab.key"
            :to="tab.to"
            class="tab"
            :class="current(tab.to) ? 'text-ink' : 'text-ink-faint'"
            :aria-current="current(tab.to) ? 'page' : undefined"
            :data-testid="`shell.tab.${tab.key}`"
            @click.capture="tapped($event, tab.to)"
          >
            <UiIcon
              :name="tab.icon"
              :bold="current(tab.to)"
            />
            <span class="sr-only">{{ t(`tabs.${tab.key}`) }}</span>
            <span
              class="dot"
              :class="current(tab.to) ? 'opacity-100' : 'opacity-0'"
              aria-hidden="true"
            />
          </NuxtLink>
        </Transition>
      </span>
    </template>
    <button
      type="button"
      class="tab text-ink-faint"
      data-tab="search"
      :aria-expanded="search.isOpen"
      :disabled="searchPending"
      aria-haspopup="dialog"
      data-testid="shell.tab.search"
      @click="overBook ? emit('leaveBook', 'search') : search.open()"
    >
      <UiIcon
        name="search"
        :class="!overBook && chrome !== 'tabs' && 'invisible'"
        data-morph="search"
      />
      <span class="sr-only">{{ t('tabs.search') }}</span>
    </button>
  </nav>
</template>

<style scoped>
.bar[popover] {
  top: auto;
  right: auto;
  margin: 0;
  padding-block: 0;
  border: none;
  background: transparent;
  overflow: visible;
  color: inherit;
}
.bar[popover] .surface {
  background: color-mix(in srgb, var(--color-surface-raised) 85%, var(--color-glass));
}
.bar::backdrop {
  background: transparent;
  pointer-events: none;
}
/* iOS 26's tab bar, from tokens only (design/tokens.json `tabBar`, `tab`,
   `tabIcon`): a 62 pt capsule of 72 pt tabs with 26 px icons. */
.bar {
  /* Four tab slots (the Friends one always holds its place; the visible surface is three wide off). */
  width: calc(4 * var(--size-tab) + 2 * var(--spacing-xs));
  /* Uniform visual scale only: the layout box and its anchors stay put; bottom-centre
     keeps the floating gap and centres a narrower capsule over the Book sheet. */
  transform-origin: 50% 100%;
  scale: var(--tab-bar-scale, 1);
  pointer-events: none;
  transition:
    transform var(--duration-standard) var(--ease-standard),
    opacity var(--duration-standard) var(--ease-standard),
    scale var(--duration-standard) var(--ease-standard);
}

/* Away and back (docs/MOTION.md, Tab bar away): down past the screen edge and
   out, transform and opacity only, so nothing is laid out again. Back over
   `standard`, away over `exit`. */
.bar.away {
  pointer-events: none;
  opacity: 0;
  transition-duration: var(--duration-exit);
  transition-timing-function: var(--ease-exit);
}
.bar.away .tab {
  pointer-events: none;
}

nav.away {
  transform: translateY(calc(100% + var(--float-bottom)));
}

.bar.still {
  transition: none;
}
/* Over the Book sheet `still` only holds the away slide; the bar's own scale still
   transitions as the sheet opens and closes (docs/MOTION.md, "Tab bar over a Book sheet"). */
.bar.still.over-book {
  transition: scale var(--duration-standard) var(--ease-standard);
}

/* The capsule's surface, centred on the bar: full width with the Friends tab, three tabs wide
   without it. The glass, edge, shadow and pill radii are the surface's own at rest; turning the
   Friends tab on or off only scales it from the old width about its centre (the script). */
.surface {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  margin-inline: auto;
  pointer-events: none;
}
.bar.no-friends .surface {
  width: calc(3 * var(--size-tab) + 2 * var(--spacing-xs));
}

/* Each tab keeps its own 72 px slot, which never changes width. */
.slot {
  display: flex;
  width: var(--size-tab);
  height: var(--size-tab-bar);
}
.tab {
  position: relative;
  display: flex;
  width: var(--size-tab);
  height: var(--size-tab-bar);
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  transition:
    translate var(--duration-standard) var(--ease-standard),
    color var(--duration-quick) var(--ease-standard);
}
.tab svg {
  width: var(--size-tab-icon);
  height: var(--size-tab-icon);
}

/* Friends off: the two tabs before its slot move in by half a tab and Search moves in from the
   other side, so the visible three sit centred in the three-tab surface, exactly as the narrower
   flex row laid them out before (transform only, slots unchanged). */
.bar.no-friends .tab[data-tab='home'],
.bar.no-friends .tab[data-tab='library'] {
  translate: calc(var(--size-tab) / 2) 0;
}
.bar.no-friends .tab[data-tab='search'] {
  translate: calc(var(--size-tab) / -2) 0;
}

/* The Friends tab turning on or off: its content fades under `standard` while its slot holds and
   the tabs beside it and the capsule's surface take the width change by transform. With Reduce
   Motion the transition is a swap (main.css). */
.tab-enter-active,
.tab-leave-active {
  transition: opacity var(--duration-standard) var(--ease-standard);
}
.tab-enter-from,
.tab-leave-to {
  opacity: 0;
}

/* 6 under the icon (`xs` + `xxs`), less the dot's own `xs`. */
.dot {
  position: absolute;
  bottom: calc((var(--size-tab-bar) - var(--size-tab-icon)) / 2 - var(--spacing-xs) * 2 - var(--spacing-xxs));
  width: var(--spacing-xs);
  height: var(--spacing-xs);
  border-radius: var(--radius-pill);
  background: var(--color-accent);
  transition: opacity var(--duration-quick) var(--ease-standard);
}
</style>
