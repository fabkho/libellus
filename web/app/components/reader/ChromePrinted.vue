<script setup lang="ts">
// The printed page's chrome (#131 phase 2, the default style): while reading
// only a folio at the foot (Reader.vue draws it into the paginator's band). On
// a wide screen two pages face each other across a soft gutter. A tap in the
// middle floats a small glass capsule up, as the tab bar floats elsewhere in
// the app — Back, where you are, Search, Contents, Aa; the search palette
// grows out of it (Search.vue).
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { stepTick, tick } from '#layers/ui/app/utils/haptics'
import type { ChromeInfo } from '~/utils/readerChrome'

const props = defineProps<{
  shown: boolean
  info: ChromeInfo
  search: 'capsule' | 'morph' | 'palette'
  /** Where the chapters start (0–1), for the scrubber's ticks and its label. */
  chapters: { fraction: number; label: string }[]
  /** The page saved as progress (0–1), a faint tick on the scrubber. */
  saved: number | null
  /** Where the member was when the slider opened (its words), while she is elsewhere now. */
  origin: string | null
  reduceMotion: boolean
}>()
const { t } = useI18n()
const emit = defineEmits<{ back: []; contents: []; type: []; search: []; setHere: []; scrub: [fraction: number, final: boolean]; returnToOrigin: [] }>()

// ------------------------------------------------------------ the scrubber
//
// The capsule's "12 % · 48 left" is where you are; tapped, the capsule grows
// into a slider across the column (the palette's clip-path morph, over
// `standard`), the page moving behind it as the thumb moves, a label over it
// saying the chapter and the page. "p. 12" at its left goes back to where you
// were; the check, a tap on the page, Back or Escape put it away.
// Press and hold anywhere on the capsule and slide: the same scrubber opens
// under the finger and follows it in one gesture (let go to stay there).
const scrubbing = defineModel<boolean>('scrubbing', { required: true })
const visible = ref(false)
const value = ref(0)
const dragging = ref(false)
const capsule = useTemplateRef<HTMLElement>('capsule')
const scrubber = useTemplateRef<HTMLElement>('scrubber')
const track = useTemplateRef<HTMLElement>('track')
let from: DOMRect | null = null

const shownValue = computed(() => (dragging.value ? value.value : props.info.fraction))
/** The Book's page at a fraction (at least 1), or null without a page count. */
const pageOf = (f: number) => (props.info.pages ? Math.max(1, Math.round(f * props.info.pages)) : null)
const chapterOf = (f: number) => [...props.chapters].reverse().find((c) => c.fraction <= f + 1e-6)?.label ?? null
const placeOf = (f: number) => {
  const page = pageOf(f)
  return page !== null ? t('reader.page', { page, count: props.info.pages }) : t('reader.percent', { percent: Math.round(f * 100) })
}
const label = computed(() => {
  const f = shownValue.value
  const chapter = chapterOf(f)
  return `${chapter ? `${chapter} · ` : ''}${placeOf(f)}`
})
/** "12 % · 48 left": the percent, and the pages left where the Book has a page count. */
const where = computed(() => {
  const percent = Math.round(props.info.fraction * 100)
  if (props.info.page === null || props.info.pages === null) return t('reader.percent', { percent })
  return t('reader.where', { percent, left: props.info.pages - props.info.page })
})

const clipOf = (outer: DOMRect, inner: DOMRect) =>
  `inset(${inner.top - outer.top}px ${outer.right - inner.right}px ${outer.bottom - inner.bottom}px ${inner.left - outer.left}px round ${inner.height / 2}px)`

async function openScrubber() {
  tick()
  from = capsule.value?.getBoundingClientRect() ?? null
  scrubbing.value = true
}
watch(scrubbing, async (on) => {
  if (on) {
    if (!from) from = capsule.value?.getBoundingClientRect() ?? null
    visible.value = true
    await nextTick()
    const el = scrubber.value
    if (!el || !from || props.reduceMotion || prefersReducedMotion()) return
    const to = el.getBoundingClientRect()
    el.animate([{ clipPath: clipOf(to, from) }, { clipPath: `inset(0px 0px 0px 0px round ${to.height / 2}px)` }], {
      duration: durationToken('standard'),
      easing: easingToken('standard'),
    })
  } else if (visible.value) {
    const el = scrubber.value
    const target = capsule.value?.getBoundingClientRect()
    if (el && target && !props.reduceMotion && !prefersReducedMotion()) {
      const to = el.getBoundingClientRect()
      await el.animate([{ clipPath: `inset(0px 0px 0px 0px round ${to.height / 2}px)` }, { clipPath: clipOf(to, target) }], {
        duration: durationToken('exit'),
        easing: easingToken('standard'),
        fill: 'forwards',
      }).finished.catch(() => undefined)
    }
    visible.value = false
    from = null
  }
})
watch(
  () => props.shown,
  (shown) => {
    if (!shown) {
      scrubbing.value = false
      visible.value = false
    }
  },
)

// ------------------------------------------------------------ haptics (utils/haptics.ts, as the progress wheel)
//
// Dragging: a light tick per detent (each page in a short book; one every
// 1 % in a long one, so a fast drag is a purr, not a buzz — and never closer
// than STEP_GAP_MS), a firmer one where a chapter begins, and one at either
// end. Android vibrates; iOS has no Vibration API: it ticks only in taps
// (opening the slider, "p. 20"), never while a finger drags, as the wheel.
let lastDetent: number | null = null
let lastChapter: number | null = null
function chapterIndexOf(f: number) {
  let index = -1
  props.chapters.forEach((c, i) => {
    if (c.fraction <= f + 1e-6) index = i
  })
  return index
}
function feel(f: number, now: number) {
  // Detents: a page in a short book, 1 % in a long one (or without a page count).
  const pages = props.info.pages ?? 100
  const per = pages <= 200 ? 1 : Math.ceil(pages / 100)
  const detent = Math.round((f * pages) / per)
  const chapter = chapterIndexOf(f)
  if (lastDetent === null) {
    lastDetent = detent
    lastChapter = chapter
    return
  }
  if (chapter !== lastChapter) {
    lastChapter = chapter
    lastDetent = detent
    try {
      navigator.vibrate?.(18)
    } catch {
      // as utils/haptics: a nicety
    }
    return
  }
  if ((f <= 0 || f >= 1) && detent !== lastDetent) {
    lastDetent = detent
    try {
      navigator.vibrate?.(14)
    } catch {
      // as above
    }
    return
  }
  if (detent !== lastDetent) {
    lastDetent = detent
    stepTick(now)
  }
}
function resetFeel() {
  lastDetent = null
  lastChapter = null
}

let lastSent = 0
let trailing: ReturnType<typeof setTimeout> | undefined
/** The page behind follows the thumb, at most every 140 ms (a new chapter has to load); the last one always. */
function send(final: boolean) {
  clearTimeout(trailing)
  const now = performance.now()
  if (final || now - lastSent > 140) {
    lastSent = now
    emit('scrub', value.value, final)
  } else trailing = setTimeout(() => send(false), 140 - (now - lastSent))
}
function fractionAt(x: number) {
  const r = track.value?.getBoundingClientRect()
  if (!r || !r.width) return value.value
  return Math.min(1, Math.max(0, (x - r.left) / r.width))
}
function onTrackDown(event: PointerEvent) {
  try {
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  } catch {
    // A scripted pointer: the moves still arrive.
  }
  dragging.value = true
  resetFeel()
  value.value = fractionAt(event.clientX)
  feel(value.value, event.timeStamp)
  send(false)
}
function onTrackMove(event: PointerEvent) {
  if (!dragging.value) return
  value.value = fractionAt(event.clientX)
  feel(value.value, event.timeStamp)
  send(false)
}
function onTrackUp() {
  if (!dragging.value) return
  dragging.value = false
  resetFeel()
  send(true)
}
function onTrackKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
  const big = event.key === 'PageUp' ? 10 : event.key === 'PageDown' ? -10 : 0
  if (!step && !big) return
  event.preventDefault()
  value.value = Math.min(1, Math.max(0, props.info.fraction + (step || big) / (props.info.pages ?? 100)))
  tick()
  send(true)
}

// Press and hold on the capsule, then slide.
let hold: { x: number; y: number; timer: ReturnType<typeof setTimeout>; id: number } | null = null
let holding = false
let swallowClick = false
function onCapsuleDown(event: PointerEvent) {
  if (scrubbing.value) return
  const target = event.currentTarget as HTMLElement
  hold = {
    x: event.clientX,
    y: event.clientY,
    id: event.pointerId,
    timer: setTimeout(async () => {
      hold = null
      holding = true
      swallowClick = true
      tick()
      resetFeel()
      try {
        target.setPointerCapture(event.pointerId)
      } catch {
        // as above
      }
      await openScrubber()
      await nextTick()
      dragging.value = true
      value.value = props.info.fraction
    }, 420),
  }
}
function onCapsuleMove(event: PointerEvent) {
  if (holding) {
    value.value = fractionAt(event.clientX)
    feel(value.value, event.timeStamp)
    send(false)
    return
  }
  if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 8) {
    clearTimeout(hold.timer)
    hold = null
  }
}
function onCapsuleUp() {
  if (hold) clearTimeout(hold.timer)
  hold = null
  if (holding) {
    holding = false
    dragging.value = false
    send(true)
  }
}
function onCapsuleClick(event: MouseEvent) {
  // The click that ends a hold is not a tap on the button under it.
  if (!swallowClick) return
  swallowClick = false
  event.stopPropagation()
  event.preventDefault()
}
</script>

<template>
  <div
    class="gutter pointer-events-none fixed inset-y-0 left-1/2 z-10"
    aria-hidden="true"
  />


  <Transition name="capsule">
    <div
      v-if="shown"
      class="capsule-wrap fixed inset-x-0 z-30 flex flex-col items-center gap-sm"
      data-testid="reader.capsule"
    >
      <button
        v-if="info.behind"
        type="button"
        class="glass edge min-h-(--size-button-sm) rounded-pill px-md text-caption text-ink-muted shadow-float"
        data-testid="reader.setHere"
        @click="$emit('setHere')"
      >
        {{ t('reader.behind', { page: info.behind }) }}
        <span class="font-medium text-accent-ink">{{ t('reader.setHere', { page: info.page !== null ? t('reader.pageOnly', { page: info.page }) : t('reader.percent', { percent: Math.round(info.fraction * 100) }) }) }}</span>
      </button>
      <!-- The search palette grows out of this capsule (BookSearch.vue), as the app's palette grows out of the tab bar. -->
      <!-- While the scrubber is open, its label stands where the progress note would. -->
      <p
        v-if="visible"
        class="glass edge figures flex min-h-(--size-button-sm) items-center rounded-pill px-md text-caption text-ink shadow-float"
        aria-live="polite"
        data-testid="reader.scrubLabel"
      >
        {{ label }}
      </p>
      <nav
        ref="capsule"
        class="capsule glass edge flex h-(--size-tab-bar) items-center gap-xxs rounded-pill px-xs shadow-float"
        :class="(search === 'palette' || visible) && 'invisible'"
        data-reader-morph="capsule"
        @pointerdown="onCapsuleDown"
        @pointermove="onCapsuleMove"
        @pointerup="onCapsuleUp"
        @pointercancel="onCapsuleUp"
        @click.capture="onCapsuleClick"
      >
        <UiRoundButton
          data-reader-morph="item"
          icon="back"
          :label="t('reader.back')"
          data-testid="reader.back"
          @click="$emit('back')"
        />
        <!-- The name starts with the "10 % · 108 left" it draws, then says what the button does (WCAG 2.5.3). -->
        <button
          type="button"
          class="figures min-h-(--size-touch) px-sm text-caption text-ink-muted"
          :aria-label="t('reader.slider.where', { where })"
          data-reader-morph="item"
          data-testid="reader.where"
          @click="openScrubber"
        >
          {{ where }}
        </button>
        <UiRoundButton
          icon="search"
          :label="t('reader.search')"
          data-reader-morph="search"
          :class="search === 'morph' && 'flying'"
          data-testid="reader.search"
          @click="$emit('search')"
        />
        <UiRoundButton
          data-reader-morph="item"
          icon="contents"
          :label="t('reader.contents')"
          data-testid="reader.contents"
          @click="$emit('contents')"
        />
        <UiRoundButton
          data-reader-morph="item"
          :label="t('reader.text')"
          data-testid="reader.type"
          @click="$emit('type')"
        >
          <span class="book-title text-body-large">A<span class="text-caption">a</span></span>
        </UiRoundButton>
      </nav>

      <!-- The scrubber: the capsule grown across the column. -->
      <section
        v-if="visible"
        ref="scrubber"
        class="scrubber glass edge absolute bottom-0 flex h-(--size-tab-bar) items-center gap-xs rounded-pill px-xs shadow-float"
        role="group"
        :aria-label="t('reader.slider.label')"
        data-testid="reader.scrubber"
      >
        <button
          v-if="origin !== null"
          type="button"
          class="figures flex min-h-(--size-touch) shrink-0 items-center gap-xxs rounded-pill pr-sm pl-xs text-caption text-accent-ink"
          :aria-label="t('reader.slider.back', { page: origin })"
          data-testid="reader.scrubBack"
          @click="tick(), $emit('returnToOrigin')"
        >
          <UiIcon
            name="repeat"
            :size="15"
          />{{ origin }}
        </button>
        <div
          ref="track"
          class="track relative h-(--size-touch) min-w-0 flex-1 cursor-pointer"
          :class="origin === null && 'ml-ms'"
          role="slider"
          tabindex="0"
          :aria-valuemin="info.pages ? 1 : 0"
          :aria-valuemax="info.pages ?? 100"
          :aria-valuenow="pageOf(shownValue) ?? Math.round(shownValue * 100)"
          :aria-valuetext="label"
          :aria-label="t('reader.slider.page')"
          data-testid="reader.scrubTrack"
          :style="{ '--f': shownValue, '--s': saved ?? -1 }"
          @pointerdown="onTrackDown"
          @pointermove="onTrackMove"
          @pointerup="onTrackUp"
          @pointercancel="onTrackUp"
          @keydown="onTrackKey"
        >
          <span
            class="rule absolute inset-x-0 top-1/2 rounded-pill bg-hairline-strong"
            aria-hidden="true"
          >
            <span class="fill absolute inset-y-0 left-0 rounded-pill bg-accent" />
          </span>
          <span
            v-for="(c, i) in chapters"
            :key="i"
            class="tick absolute top-1/2 bg-ink-ghost"
            :style="{ left: `${c.fraction * 100}%` }"
            aria-hidden="true"
          />
          <span
            v-if="saved !== null"
            class="tick saved absolute top-1/2 bg-ink-faint"
            aria-hidden="true"
          />
          <span
            class="thumb absolute top-1/2 rounded-pill bg-accent"
            :class="dragging && 'on'"
            aria-hidden="true"
          />
        </div>
        <UiRoundButton
          icon="check"
          :label="t('reader.slider.done')"
          data-testid="reader.scrubDone"
          @click="scrubbing = false"
        />
      </section>
    </div>
  </Transition>
</template>

<style scoped>
/* Two facing pages: a soft crease down the gutter, like the spine crease on a cover. Only when the spread shows. */
.gutter {
  display: none;
  width: var(--spacing-xxl);
  transform: translateX(-50%);
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in srgb, var(--color-ink) 4%, transparent) 46%,
    color-mix(in srgb, var(--color-ink) 7%, transparent) 50%,
    color-mix(in srgb, var(--color-ink) 4%, transparent) 54%,
    transparent
  );
}
@media (orientation: landscape) and (min-width: 800px) {
  .gutter {
    display: block;
  }
}
/* While the palette's own magnifier flies, the capsule's stays hidden (one icon on screen). */
.flying :deep(svg) {
  visibility: hidden;
}
.capsule-wrap {
  bottom: calc(var(--float-bottom) - var(--viewport-pan, 0px));
}
.capsule {
  touch-action: none;
}
/* The scrubber spans the column, `ms` in from its sides, where the capsule stood. */
.scrubber {
  left: var(--spacing-ms);
  right: var(--spacing-ms);
  max-width: calc(var(--size-max-content) - 2 * var(--spacing-ms));
  margin-inline: auto;
}
.track {
  touch-action: none;
}
.track .rule {
  height: var(--stroke-focus);
  transform: translateY(-50%);
}
.track .fill {
  width: calc(var(--f) * 100%);
}
.track .tick {
  width: var(--stroke-hairline);
  height: var(--spacing-sm);
  transform: translate(-50%, -50%);
}
.track .tick.saved {
  left: calc(var(--s) * 100%);
  width: var(--stroke-focus);
  height: var(--spacing-ms);
  border-radius: var(--radius-pill);
}
.track .thumb {
  left: calc(var(--f) * 100%);
  width: var(--spacing-md);
  height: var(--spacing-md);
  transform: translate(-50%, -50%);
  box-shadow: 0 0 var(--spacing-sm) color-mix(in srgb, var(--color-accent) 45%, transparent);
  transition: transform var(--duration-quick) var(--ease-standard);
}
.track .thumb.on {
  transform: translate(-50%, -50%) scale(1.3);
}
.track:focus-visible {
  outline: none;
}
.track:focus-visible .thumb {
  outline: var(--stroke-focus) solid var(--color-accent);
  outline-offset: var(--spacing-xxs);
}
.capsule-enter-active {
  transition:
    opacity var(--duration-standard) var(--ease-standard),
    transform var(--duration-standard) var(--ease-standard);
}
.capsule-leave-active {
  transition:
    opacity var(--duration-exit) var(--ease-exit),
    transform var(--duration-exit) var(--ease-exit);
}
.capsule-enter-from,
.capsule-leave-to {
  opacity: 0;
  transform: translateY(var(--spacing-md));
}
</style>
