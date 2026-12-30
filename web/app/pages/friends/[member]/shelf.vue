<script setup lang="ts">
// Her shelf (wave E, E2): the Books she has finished, as Regal's 3D Stack, built on the device from her
// finished history (data/memberShelf.ts `memberShelfFromFinished`) — a mirror of her year in review
// (this folder's `[year].vue`): the same pushed screen in the tab layout, the same top bar and Back
// (her own page when there is nowhere to go back to), the same store read — her profile, loaded each
// time the page shows, and read first when the address is opened straight (stores/memberProfile.ts) —
// and the same quiet notes for a member who is not there or whose profile could not be read.
//
// Where the year page shows a year, this one shows her shelf: her whole finished history, and nothing else of
// her Library, each Book's Spine in its cover's colour. Her profile carries her newest twelve only (it answers
// every profile load, the ones opened from a feed card included, so it must not grow with her history), so her
// history is read page by page here (`stores/memberProfile.ts` `loadWholeShelf`: the first `SHELF_PAGE` rows,
// then every page behind them until the keyset is null). The options are the
// Library's own Regal page's (stores/shelf.ts `buildDocument`): the device's zone for the days, the
// covers' hosts, and the page's origin, so our stored copies load. Her profile carries no blurb, so no
// `descriptionOf` is passed: a Book's back is drawn without one.
//
// **Everything, then one draw.** Regal keys an in-memory document by object identity (its
// `memorySource`), and a new document is not an append to it: it is a fresh Library, so the stage tears itself
// down and builds again — the scene, the camera, the scroll and the gesture state with it. Handing it her
// profile's twelve, then page after page, is therefore three redraws mid-gesture. So nothing is drawn until the
// read is over: the page holds its plain surface with a quiet loading line, the count already naming what the
// history holds (`counts.read`), and the document is built once from the whole list and never replaced after
// that. A read that stopped early (a page refused, offline) is not drawn as if it were all of her either: the
// page says what it holds and why above the pile, and the retry asks for the rest.
//
// Nothing finished (or her *Finished* switch off): a quiet line, no empty room. Regal's chunk could not
// be had (offline before it was ever fetched): a quiet word, no crash.
import { useChunkRecovery } from '~/composables/useChunkRecovery'
import { describeError, isChunkError } from '~/data/errorLog'
import { memberShelfFromFinished } from '~/data/memberShelf'
import { useMemberProfileStore } from '~/stores/memberProfile'

definePageMeta({
  layout: 'tabs',
  screen: 'memberShelf',
  pushed: true,
  // Her id and nothing else in the address. A build without Regal has no shelf to draw
  // (`appConfig.regal`, regal.config.ts): the address is then a page that doesn't exist, as `/profile/shelf`'s is.
  validate: (route) =>
    useAppConfig().regal === true && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(route.params.member)),
})

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const members = useMemberProfileStore()
const { count } = useFigures()

const id = computed(() => String(route.params.member))
const view = computed(() => members.viewOf(id.value))
const name = computed(() => view.value.profile?.member.name?.trim() || t('member.someone'))
/** Her profile as the caller may see it, or null (a private account she does not follow, nobody, not known yet). */
const open = computed(() => {
  const p = view.value.profile
  return p && p.visible ? p : null
})
/** Her finish is not for the caller: a dead link, a private account, or her *Finished* switch (the quiet state). */
const missing = computed(() => view.value.loaded && !open.value)

useHead({ title: () => `${t('member.shelfTitle', { name: name.value })} · ${t('app.name')}` })

// Loaded each time the page shows (opened afresh, or shown again from the router's cache of pages), as her
// year page does: her profile is what her shelf is built from.
let showing = false
function show() {
  if (showing) return
  showing = true
  void members.load(id.value)
}
onMounted(show)
onActivated(show)
onDeactivated(() => (showing = false))
watch(id, () => void members.load(id.value))
// Back online while the page is open: a profile it missed may be there now, and her history with it.
const online = useOnline()
watch(online, (now) => now && showing && void members.load(id.value))
// Her history, once, before anything is drawn: her whole list page by page (store: `loadWholeShelf`), one page
// after the other until the keyset is null. `immediate`: opened from her profile the store holds her already, so
// her switch never *changes* here, and a watch that only fired on a change would never ask.
//
// One read at a time for the session: the store answers a history it already holds whole with no request at all
// (`loadShelf` returns early and the loop finds no page behind it), so re-entering the page asks nothing and builds
// no second document. Leaving the page does not stop the read: the store keeps it for the session, so coming back
// finds it finished, or picks it up where it stands.
let reading = false
async function readWholeShelf() {
  if (reading || !open.value?.sections.finished) return
  reading = true
  try {
    await members.loadWholeShelf(id.value)
  } finally {
    reading = false
  }
}
watch(() => open.value?.sections.finished, (finished) => finished && void readWholeShelf(), { immediate: true })
// A page that failed is asked for again on a tap (`retryShelf`), and the connection coming back does it by itself.
watch(online, (now) => now && showing && void readWholeShelf())

/** Her whole history is held: every page of it came back (`shelf.whole`). */
const whole = computed(() => view.value.shelf.whole)
/** A page of it is on its way (the first, or one behind it): the page says it is busy, not stuck. */
const busy = computed(() => view.value.shelf.loading || view.value.shelf.more)
/** A page of it did not come back: what is held is said with the way on, never drawn as all of her. */
const shelfFailed = computed(() => !whole.value && !busy.value && (!!view.value.shelf.error || !!view.value.shelf.next))

// The covers' hosts and the page's origin, exactly as the Library's own shelf asks for them (stores/shelf.ts
// `buildDocument`): the hosts direct, our stored copies made absolute against the origin.
const covers = { ...useCoverHosts(), proxy: false }
const origin = useRequestURL().origin
/**
 * The rows her document is built from: her whole list, and **only** her whole list. The profile's twelve are never a
 * stand-in for it (a document built from them and replaced by the next one is exactly the teardown this page
 * avoids). Empty until the read is over; `library` is what says whether there is anything to draw.
 */
const books = computed(() => (whole.value ? view.value.shelf.items : []))
/**
 * How many Books the count says. While the pages are read: what the first page says her history holds (it may show as
 * soon as `total` is known, before anything is drawn). Once it is read: exactly the Books drawn. And when a page did
 * not come back: nothing, because nothing is drawn then — a count is never allowed to claim more than the pile holds.
 */
const total = computed(() => (shelfFailed.value ? 0 : whole.value ? books.value.length : (view.value.shelf.total ?? 0)))
/**
 * Her finished Books as her shelf's library document, built on the device and never fetched: built once, from the
 * whole list, and the stage mounts with this document and never sees another (Regal keys a document by its identity,
 * so a second one is a second Library, not an append).
 */
const library = computed(() =>
  books.value.length ? memberShelfFromFinished(books.value, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', covers, origin }) : null,
)
const countText = computed(() => t('shelf.count', { count: count(total.value) }, total.value))
/** Nothing is drawn while her history is read: the page's own plain surface, the quiet line, and the count that is known. */
const pending = computed(() => !library.value && !shelfFailed.value && !!view.value.loaded && !!open.value?.sections.finished)

// The 3D has the document and is drawing it.
const ready = ref(false)
// Regal's chunk could not be had (offline before it was ever fetched): a quiet word instead of the 3D.
const noChunk = ref(false)
const { offered: updateOffered, recovering, recover, updateAndRetry } = useChunkRecovery()
onErrorCaptured((error) => {
  if (!isChunkError(describeError(error).message)) return true
  noChunk.value = true
  void recover(error)
  return false
})

// A page of her history that could not be read, with nothing drawn (`shelfFailed`): said on the page's own surface,
// with the count of what is held, and asked for again on a tap (never a screen without a way on). The read picks up
// at the page it stopped at, so nothing already held is asked for twice.
function retryShelf() {
  void readWholeShelf()
}

// The hero hands off to a header row as the pile moves under it. Regal owns that
// movement (its camera, not the page: the page itself never scrolls and the stage
// emits no progress, only `ready`), so the page keeps its own proxy of it: wheel and
// drag gestures over the stage's box accumulate into `scrollDist`, and the handoff plays
// out over MORPH_PX of them. A proxy, not the camera: it can sit slightly off the pile
// after a long scroll, and it resets whenever the document is rebuilt (a new document
// restarts the camera at the top). While a Book is out the pile does not move, so the
// handoff holds still too.
const MORPH_PX = 120
const scrollDist = ref(0)
const reduceMotion = ref(false)
const stageWrap = ref<HTMLElement | null>(null)
const stage = ref<{ picked: boolean; putAway: () => void } | null>(null)
function addDist(px: number) {
  if (stage.value?.picked || !stageWrap.value) return
  scrollDist.value = Math.min(MORPH_PX, Math.max(0, scrollDist.value + px))
}
function onStageWheel(event: WheelEvent) {
  addDist(event.deltaY)
}
let lastY = 0
let tracking = false
function onStagePointerDown(event: PointerEvent) {
  tracking = true
  lastY = event.clientY
}
function onPointerMove(event: PointerEvent) {
  if (!tracking) return
  if (event.pointerType === 'mouse' && (event.buttons & 1) !== 1) return
  const dy = event.clientY - lastY
  lastY = event.clientY
  if (dy !== 0) addDist(-dy)
}
function endTracking() {
  tracking = false
}
function onKey(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (!stageWrap.value || (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName))) return
  if (event.key === 'ArrowDown') addDist(24)
  else if (event.key === 'ArrowUp') addDist(-24)
  else if (event.key === 'PageDown') addDist(96)
  else if (event.key === 'PageUp') addDist(-96)
  else if (event.key === 'End') addDist(MORPH_PX)
  else if (event.key === 'Home') addDist(-MORPH_PX)
}
onMounted(() => {
  reduceMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', endTracking)
  window.addEventListener('pointercancel', endTracking)
  window.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', endTracking)
  window.removeEventListener('pointercancel', endTracking)
  window.removeEventListener('keydown', onKey)
})
// A rebuilt document restarts the camera at the top of the pile: the handoff with it.
watch(library, () => {
  scrollDist.value = 0
})
/** 0 at rest, 1 handed off; Reduce Motion snaps between the two states instead of morphing. */
const morph = computed(() => (reduceMotion.value ? (scrollDist.value > 8 ? 1 : 0) : scrollDist.value / MORPH_PX))
const heroStyle = computed(() => ({
  opacity: String(1 - morph.value),
  transform: `translateY(${-12 * morph.value}px)`,
}))
const headerStyle = computed(() => ({ opacity: String(morph.value) }))

// Back to her page, where she came from (or to it, opened from an address), as her year page's Back.
function back() {
  if (canGoBack(window.history.state)) router.back()
  else void navigateTo(`/friends/${id.value}`)
}
</script>

<template>
  <div
    class="fixed inset-0 mx-auto flex max-w-(--size-max-content) flex-col overflow-hidden bg-surface text-ink"
    data-testid="memberShelf"
  >
    <UiAmbient :colors="books[0]?.book.coverColors ?? null" />
    <UiTopBar
      :back-label="t('member.back')"
      back-testid="memberShelf.back"
      @back="back"
    />
    <!-- The header the hero hands off to: an overlay, never layout, so the 3D's box does not
         move when it arrives. A visual mirror of the hero (aria-hidden: the hero's h1 stays
         the page's one name); it fades in over the pile's first gestures, count and all. -->
    <div
      class="member-header pointer-events-none absolute inset-x-0 top-0 z-10"
      :style="headerStyle"
      aria-hidden="true"
      data-testid="memberShelf.header"
    >
      <div class="bar-top safe-x">
        <div class="flex h-(--size-touch) items-center justify-center gap-sm px-xl">
          <p
            class="text-body font-medium"
            data-testid="memberShelf.headerTitle"
          >
            {{ t('member.shelf') }}
          </p>
          <p
            v-if="total > 0"
            class="figures text-meta text-ink-muted"
            data-testid="memberShelf.headerCount"
          >
            {{ countText }}
          </p>
        </div>
      </div>
    </div>

    <FriendsNote
      v-if="missing"
      heading
      :title="t('follow.missingTitle')"
      data-testid="memberShelf.missing"
    />

    <!-- Her page came, her profile could not be read (offline, or it failed): not a dead link. -->
    <FriendsNote
      v-else-if="view.error && !view.loaded"
      heading
      :text="view.error === 'offline' ? t('member.offline') : t('member.loadError')"
      data-testid="memberShelf.loadError"
    >
      <UiButton
        v-if="view.error !== 'offline'"
        tone="secondary"
        size="md"
        data-testid="memberShelf.retry"
        @click="members.load(id)"
      >
        {{ t('member.retry') }}
      </UiButton>
    </FriendsNote>

    <!-- Nothing finished, or her *Finished* switch is off: the quiet state, never an empty room. -->
    <FriendsNote
      v-else-if="!pending && !shelfFailed && !library"
      heading
      :text="t('member.shelfEmpty', { name })"
      data-testid="memberShelf.empty"
    />

    <template v-else>
      <section
        class="member-hero relative flex flex-col items-center px-xl pt-md text-center"
        :style="heroStyle"
      >
        <!-- The h1 carries her name too (hidden), so the page is named in full; the drawn eyebrow is not read twice. -->
        <p
          class="eyebrow"
          aria-hidden="true"
          data-testid="memberShelf.eyebrow"
        >
          {{ t('member.shelfTitle', { name }) }}
        </p>
        <h1
          class="title mt-sm"
          data-testid="memberShelf.title"
        >
          <span class="sr-only">{{ t('member.shelfTitle', { name }) }}, </span>{{ t('member.shelf') }}
        </h1>
        <!-- The count says what her history holds, as soon as the first page says it: nothing is drawn while it is read. -->
        <p
          v-if="total > 0"
          class="figures mt-xs text-meta text-ink-muted"
          data-testid="memberShelf.count"
        >
          {{ countText }}
        </p>
      </section>

      <!-- Her whole history is read before anything is drawn (`loadWholeShelf`, then one document, built once): the
           page's plain surface meanwhile, as the row's cards wait (no stand-in, no empty room), with the quiet line. -->
      <div
        v-if="pending"
        class="safe-bottom flex flex-1 items-center justify-center px-xl text-center"
        :aria-busy="true"
      >
        <p
          class="text-subhead text-ink-muted"
          aria-live="polite"
          data-testid="memberShelf.loading"
        >
          {{ t('shelf.loading') }}
        </p>
      </div>

      <!-- A page of her history did not come back: nothing is drawn (a partial pile drawn as all of her is the lie the
           owner asked us out of), the count above says what is held, and the way on is here. -->
      <FriendsNote
        v-else-if="shelfFailed"
        heading
        :text="view.shelf.error === 'offline' ? t('member.offline') : t('member.shelfMore', { name })"
        data-testid="memberShelf.moreError"
      >
        <UiButton
          v-if="view.shelf.error !== 'offline'"
          tone="secondary"
          size="md"
          :disabled="busy"
          data-testid="memberShelf.moreRetry"
          @click="retryShelf"
        >
          {{ t('member.retry') }}
        </UiButton>
      </FriendsNote>

      <template v-else>
        <!-- The Stack fills what is left of the phone, as the Library's own shelf has it (pages/profile/shelf.vue):
             its view reaches up behind the heading and the bar, so the pile fills the screen and a Book taken out
             stands clear of the bar. -->
        <div
          class="safe-bottom relative min-h-0 flex-1"
          :aria-busy="!ready || undefined"
        >
          <div
            ref="stageWrap"
            class="relative h-full"
            @wheel.passive="onStageWheel"
            @pointerdown="onStagePointerDown"
          >
            <div
              v-if="!noChunk"
              class="lift absolute inset-x-0 bottom-0"
            >
              <LazyShelfStage
                ref="stage"
                :library="library"
                :class="ready && 'ready'"
                data-testid="memberShelf.stage"
                @ready="ready = true"
              />
            </div>
            <div
              v-else
              class="absolute inset-0 flex flex-col items-center justify-center gap-md px-xl text-center"
            >
              <p
                class="text-subhead text-ink-muted"
                data-testid="memberShelf.noChunk"
              >
                {{ updateOffered ? t('common.chunkFailed') : t('shelf.noChunk') }}
              </p>
              <UiButton
                v-if="updateOffered"
                tone="secondary"
                size="md"
                :disabled="recovering"
                data-testid="memberShelf.updateRetry"
                @click="updateAndRetry"
              >
                {{ recovering ? t('common.updating') : t('common.updateAndRetry') }}
              </UiButton>
            </div>
            <span
              v-if="!ready && !noChunk"
              class="sr-only"
              aria-live="polite"
              data-testid="memberShelf.loading"
            >{{ t('shelf.loading') }}</span>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
/* Her shelf's name where the year page draws its year: the same large, light figure. */
.title {
  font-size: calc(var(--text-figure) * 2);
  line-height: 1;
  font-weight: var(--font-weight-light);
  letter-spacing: var(--text-figure--letter-spacing);
}
/* The handoff: the hero rises a touch and fades as the header arrives over it, so the
   two read as one title moving up rather than two swapping. The pile scrolls in its own
   box below; the Books never draw over the hero's text. Reduce Motion: the two states
   swap instead of morphing (the global rule shortens the transitions, `morph` snaps). */
.member-hero {
  transition: opacity var(--duration-standard) var(--ease-standard), transform var(--duration-standard) var(--ease-standard);
  will-change: opacity, transform;
}
.member-header {
  background: linear-gradient(to bottom, var(--color-surface) 55%, transparent);
  transition: opacity var(--duration-standard) var(--ease-standard);
  will-change: opacity;
}
/* Regal starts with the top of the pile in the middle of its view. Its view reaches up behind the heading and the bar,
   so the pile starts above the middle and fills the rest, as on the Library's own shelf (pages/profile/shelf.vue). */
.lift {
  top: -20%;
}
</style>
