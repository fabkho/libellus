<script setup lang="ts">
// A friend's Currently reading as an immutable preview of Home's Accordion shelf (docs/plans/friends-social-progress-follows.md §3.1):
// one open jacket plus up to two titled cloth spines, three books in one row; read-only (no reading store, no writes/actions).
// The page owns the h2; cover/title open the Book through FriendsMemberBookLink (Manual/unverified opens nothing).
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { clothOf, formatAuthors, glowOf } from '#layers/ui/app/utils/cloth'
import { memberProgressOf } from '~/data/memberProgress'
import type { MemberProfile } from '~/data/socialShapes'
import { useCoverHosts } from '~/composables/useCoverHosts'
import { useProgressText } from '~/composables/useProgressText'
import { useDays } from '~/composables/useDays'
import { coverImage } from '~/utils/coverRef'
import {
  memberAccordionClamp,
  memberAccordionDragAxis,
  memberAccordionDragOffset,
  memberAccordionHasPicker,
  memberAccordionKeyTarget,
  memberAccordionNext,
  memberAccordionOwnsCapture,
  memberAccordionShift,
  memberAccordionSwipeDirection,
  memberAccordionWeights,
} from '~/utils/memberReadingAccordion'

type MemberReading = Extract<MemberProfile, { visible: true }>['reading'][number]
type Drag = { id: number; x: number; y: number; last: number; time: number; velocity: number; offset: number; panning: boolean }

const props = defineProps<{ reading: readonly MemberReading[] }>()

const { t, n } = useI18n()
const text = useProgressText()
const { formatDay } = useDays()
// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover`.
const coverHosts = { ...useCoverHosts(), proxy: false }

const active = ref(0)
const opens = ref<number[]>([])
const stage = useTemplateRef<HTMLDivElement>('stage')
const picker = useTemplateRef<HTMLDivElement>('picker')
let frame = 0
let drag: Drag | null = null
let suppressClickUntil = 0

const pickerShown = computed(() => memberAccordionHasPicker(props.reading.length))

const books = computed(() => props.reading.map((entry, index) => {
  const shown = shownBook(entry.book, t('book.outsideCatalogue'))
  const view = memberProgressOf(entry.progress)
  const value = view.value
  const words = text(value, view.pageCount)
  const spinePercent = view.percent === null ? null : t('book.progress.percent', { percent: view.percent })
  const position = t('home.readingPosition', { title: shown.title, position: index + 1, count: props.reading.length })
  const label = spinePercent ? `${position}, ${spinePercent}` : position
  const marks = !!value && 'page' in value && !!view.pageCount && !view.atEnd
  const currentText = value && 'page' in value && view.pageCount ? n(value.page) : ''
  const totalText = view.pageCount ? n(view.pageCount) : ''
  const marksAt = `${Math.round(view.fraction * 100)}%`
  // Home's card wording: a page of a known length keeps the percent below; a read kept in percent says it once.
  const footerPercent = view.percent !== null && !(value && 'percent' in value) ? t('book.progress.percent', { percent: view.percent }) : null
  const bigWords = !footerPercent && !!value && 'percent' in value
  const barValue = footerPercent ? `${footerPercent} · ${words.value}` : words.value
  const tint = entry.book.coverColors ? `rgb(${glowOf(entry.book.coverColors).a})` : `var(--color-cloth${clothOf(shown.title)})`
  const authorLine = formatAuthors(shown.authors, t('common.etAl'))
  const started = entry.startedOn ? t('member.startedOn', { day: formatDay(entry.startedOn) }) : null
  return {
    entry, index, shown, view, value, words, marks, currentText, totalText, marksAt,
    percentText: footerPercent, spinePercent, bigWords, barValue, tint, label, started, authorLine,
    cover: coverImage(shown, 'lg', coverHosts),
  }
}))

const styled = computed(() => {
  const count = books.value.length
  const weights = books.value.map((book) => opens.value[book.index] ?? 0)
  const center = weights.reduce((sum, open, index) => sum + open * index, 0)
  const shift = memberAccordionShift(center, count)
  let before = 0
  return books.value.map((book) => {
    const open = weights[book.index] ?? 0
    const style = {
      '--open': open,
      '--index': book.index - shift,
      '--before': before,
      '--tint': book.tint,
    }
    before += open
    return { ...book, style }
  })
})

function settle() {
  cancelAnimationFrame(frame)
  frame = 0
  drag = null
  opens.value = memberAccordionWeights(active.value, props.reading.length)
}

watch(
  () => props.reading.map((entry) => entry.book.id),
  (next, previous) => {
    if (previous && next.length === previous.length && next.every((id, index) => id === previous[index])) return
    const count = next.length
    if (!count) {
      active.value = 0
      opens.value = []
      cancelAnimationFrame(frame)
      frame = 0
      drag = null
      return
    }
    const kept = previous ? next.indexOf(previous[active.value] ?? '') : -1
    active.value = kept >= 0 ? kept : Math.min(active.value, count - 1)
    settle()
  },
  { immediate: true },
)

function select(index: number, swiped = false) {
  const count = props.reading.length
  if (!count) return
  const target = memberAccordionClamp(index, count)
  const from = props.reading.map((_, at) => opens.value[at] ?? 0)
  cancelAnimationFrame(frame)
  active.value = target
  const duration = prefersReducedMotion() ? 0 : swiped ? 260 : 480
  const start = performance.now()
  const tick = (now: number) => {
    const t = duration === 0 ? 1 : Math.min(1, Math.max(0, (now - start) / duration))
    const mix = swiped ? 1 - (1 - t) ** 3 : t * t * (3 - 2 * t)
    opens.value = from.map((open, at) => open * (1 - mix) + (at === target ? mix : 0))
    if (t < 1) frame = requestAnimationFrame(tick)
  }
  tick(start)
}

function choose(index: number) {
  stage.value?.focus({ preventScroll: true })
  select(index)
}

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const target = memberAccordionKeyTarget(event.key, active.value, props.reading.length)
  if (target === null) return
  event.preventDefault()
  if (picker.value?.contains(event.target as Node)) {
    select(target)
    void nextTick(() => picker.value?.querySelectorAll<HTMLButtonElement>('button')[active.value]?.focus({ preventScroll: true }))
  } else choose(target)
}

function down(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || props.reading.length <= 1) return
  // UiPressLink navigates on a mouse press; here it waits for the click, as on touch, so the press can drag.
  if (event.pointerType === 'mouse' && event.target instanceof Element && event.target.closest('a')) event.stopPropagation()
  drag = {
    id: event.pointerId, x: event.clientX, y: event.clientY, last: event.clientX,
    time: event.timeStamp, velocity: 0, offset: 0, panning: false,
  }
}

function move(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  // A mouse can leave the stage and be released before it has been captured.
  if (event.pointerType === 'mouse' && !event.buttons) {
    up(event)
    return
  }
  const dx = event.clientX - drag.x
  const dy = event.clientY - drag.y
  if (!drag.panning) {
    const axis = memberAccordionDragAxis(dx, dy)
    if (!axis) return
    if (axis === 'y') {
      drag = null
      return
    }
    cancelAnimationFrame(frame)
    try {
      stage.value?.setPointerCapture(event.pointerId)
    } catch {
      // A pointer that already ended has no capture to take; the release still settles the row.
    }
    drag.panning = true
  }
  const dt = event.timeStamp - drag.time
  const velocity = dt > 0 ? (drag.last - event.clientX) / dt : 0
  drag.velocity = dt > 85 ? 0 : 0.35 * drag.velocity + 0.65 * velocity
  drag.last = event.clientX
  drag.time = event.timeStamp
  drag.offset = memberAccordionDragOffset(dx, stage.value?.clientWidth ?? 0)
  if (prefersReducedMotion()) return
  const count = props.reading.length
  const center = memberAccordionClamp(active.value + drag.offset, count)
  opens.value = props.reading.map((_, at) => Math.max(0, 1 - Math.abs(center - at)))
}

function up(event: PointerEvent) {
  if (!memberAccordionOwnsCapture(event.type, event.target === event.currentTarget)) return
  if (!drag || drag.id !== event.pointerId) return
  const gesture = drag
  drag = null
  if (!gesture.panning) return
  suppressClickUntil = performance.now() + 340
  const direction = memberAccordionSwipeDirection(gesture.offset, gesture.velocity, event.timeStamp - gesture.time)
  const step = event.type === 'pointerup' ? direction : 0
  select(memberAccordionNext(active.value, step, props.reading.length), true)
}

function click(event: MouseEvent) {
  if (suppressClickUntil && event.detail && performance.now() < suppressClickUntil) {
    event.preventDefault()
    event.stopPropagation()
    suppressClickUntil = 0
  }
}

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  frame = 0
  drag = null
})
</script>

<template>
  <div
    v-if="books.length"
    class="accordion"
    data-testid="member.readingAccordion"
    @keydown="keydown"
  >
    <div
      ref="stage"
      class="stage"
      role="group"
      :aria-label="t('member.reading')"
      tabindex="-1"
      :style="{ '--neighbours': Math.min(2, books.length - 1) }"
      @pointerdown.capture="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
      @lostpointercapture="up"
      @click.capture="click"
      @dragstart.prevent
    >
      <div
        v-for="book in styled"
        :key="book.entry.book.id"
        class="book"
        :style="book.style"
        :data-long="book.shown.title.length > 10 || undefined"
        :data-testid="book.index === active ? 'member.readingAccordion.open' : undefined"
      >
        <div class="jacket">
          <article
            class="card"
            :inert="book.index !== active"
          >
            <UiAmbient
              class="card-light"
              :colors="book.entry.book.coverColors"
              shape="card"
            />
            <div class="card-cover">
              <FriendsMemberBookLink
                :book="book.entry.book"
                class="block"
                tabindex="-1"
                aria-hidden="true"
                :data-testid="book.index === active ? 'member.readingAccordion.cover' : undefined"
              >
                <UiBookCover
                  :title="book.shown.title"
                  :authors="book.shown.authors"
                  v-bind="book.cover"
                  :thumbhash="book.shown.coverThumbhash"
                  :colors="book.shown.coverColors"
                  size="lg"
                  glow
                  :eager="book.index === active"
                />
              </FriendsMemberBookLink>
            </div>
            <div class="card-details">
              <FriendsMemberBookLink
                :book="book.entry.book"
                class="card-link"
                :data-testid="book.index === active ? 'member.readingAccordion.book' : undefined"
              >
                <span
                  class="card-title book-title title-wrap text-book-title"
                  :data-testid="book.index === active ? 'member.readingAccordion.title' : undefined"
                >{{ book.shown.title }}</span>
                <span
                  v-if="book.authorLine"
                  class="card-author"
                >
                  <span class="author-line text-body text-ink-muted">{{ book.authorLine }}</span>
                </span>
              </FriendsMemberBookLink>
              <div class="card-bar">
                <div
                  v-if="book.marks"
                  class="marks"
                  aria-hidden="true"
                  :style="{ '--at': book.marksAt, '--cur-w': `${book.currentText.length}ch`, '--total-w': `${book.totalText.length}ch` }"
                >
                  <span
                    class="mark cur figures"
                    :data-testid="book.index === active ? 'member.readingAccordion.progressValue' : undefined"
                  >{{ book.currentText }}</span>
                  <span
                    class="mark total figures"
                    :data-testid="book.index === active ? 'member.readingAccordion.progressTotal' : undefined"
                  >{{ book.totalText }}</span>
                  <span class="tick" />
                </div>
                <UiProgress
                  :fraction="book.view.fraction"
                  :label="t('book.progress.label')"
                  :value-text="book.barValue"
                  :class="book.marks && 'mt-xs'"
                  :data-testid="book.index === active ? 'member.readingAccordion.progressBar' : undefined"
                />
              </div>
              <div class="card-footer">
                <p
                  class="prog text-meta wrap-anywhere"
                  :data-testid="book.index === active ? 'member.readingAccordion.progress' : undefined"
                >
                  <span
                    v-if="book.view.atEnd"
                    class="the-end text-body text-ink"
                    :data-testid="book.index === active ? 'member.readingAccordion.theEnd' : undefined"
                  >{{ t('book.progress.theEnd') }}</span>
                  <template v-else>
                    <span
                      v-if="book.percentText"
                      class="pct figures"
                      :data-testid="book.index === active ? 'member.readingAccordion.progressPercent' : undefined"
                    >{{ book.percentText }}</span>
                    <span
                      v-else
                      class="figures"
                      :class="!book.value ? 'text-ink-faint' : book.bigWords ? 'pct' : 'text-ink-muted'"
                      :data-testid="book.index === active ? 'member.readingAccordion.progressValue' : undefined"
                    >{{ book.value ? book.words.value : t('member.notStarted') }}</span>
                  </template>
                </p>
                <span
                  v-if="book.started"
                  class="started figures text-meta text-ink-faint"
                  :data-testid="book.index === active ? 'member.readingAccordion.started' : undefined"
                >{{ book.started }}</span>
              </div>
            </div>
          </article>
          <!-- Closed spines stay dark on paper too: their small figures need the dark room's ink. -->
          <span
            class="rules"
            data-theme="dark"
            aria-hidden="true"
          >
            <span
              v-if="book.spinePercent"
              class="end figures text-meta"
              :data-testid="book.index !== active ? 'member.readingAccordion.spinePercent' : undefined"
            >{{ book.spinePercent }}</span>
          </span>
          <button
            v-if="book.index !== active"
            type="button"
            class="select-book"
            :aria-label="book.label"
            :tabindex="pickerShown ? -1 : 0"
            data-testid="member.readingAccordion.spine"
            @click="choose(book.index)"
          />
        </div>
      </div>
    </div>
    <div
      v-if="pickerShown"
      ref="picker"
      class="picker scrollbar-none"
      role="tablist"
      :aria-label="t('member.reading')"
      data-testid="member.readingAccordion.picker"
    >
      <button
        v-for="book in books"
        :key="book.entry.book.id"
        type="button"
        role="tab"
        :aria-selected="active === book.index"
        :aria-label="book.label"
        :tabindex="book.index === active ? 0 : -1"
        :style="{ '--weight': opens[book.index] ?? 0 }"
        data-testid="member.readingAccordion.pick"
        @click="select(book.index)"
      />
    </div>
    <span
      class="sr-only"
      role="status"
      data-testid="member.readingAccordion.status"
    >{{ books[active]?.label }}</span>
  </div>
</template>

<style scoped>
.accordion {
  container-type: inline-size;
  margin-inline: calc(-1 * var(--spacing-bar));
}
.stage {
  --card-pad: var(--spacing-inset);
  --card-gap: var(--spacing-md);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  isolation: isolate;
  overflow: clip;
  touch-action: pan-y pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
}
.stage:focus-visible {
  outline: var(--stroke-focus) solid var(--color-accent);
  outline-offset: var(--spacing-xs);
  border-radius: var(--radius-lg);
}
.book {
  --step: var(--size-touch);
  --spine: calc(var(--step) - var(--spacing-grabber));
  --cover: var(--size-cover-lg);
  --full: calc(100cqw - var(--neighbours) * var(--step));
  --extra: calc(var(--full) - var(--spine));
  --start: calc(var(--card-pad) + var(--cover) + var(--card-gap));
  --closed: calc(1 - var(--open));
  --turn: calc(var(--closed) * var(--closed) * (3 - 2 * var(--closed)));
  --lift: calc(var(--spacing-lg) * var(--open) * var(--closed));
  --cloth: color-mix(in srgb, var(--tint) 38%, var(--color-cloth2));
  --foil: color-mix(in srgb, var(--color-cloth-ink) 70%, transparent);
  --rule: var(--stroke-hairline);
  position: relative;
  grid-area: 1 / 1;
  min-width: 0;
  width: calc(var(--spine) + var(--extra) * var(--open));
  transform: translateX(calc(var(--index) * var(--step) + var(--before) * var(--extra)));
  border-radius: calc(var(--radius-tail) + (var(--radius-lg) - var(--radius-tail)) * var(--open));
}
.jacket {
  position: relative;
  height: 100%;
  border-radius: inherit;
  overflow: clip;
  background: var(--color-surface-raised);
}
.jacket::before,
.jacket::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
}
.jacket::before {
  opacity: var(--closed);
  --shine: color-mix(in srgb, var(--color-cloth-ink) 9%, transparent);
  --shade: color-mix(in srgb, var(--color-surface-stage) 55%, transparent);
  background:
    linear-gradient(90deg, var(--shade), var(--shine) 7%, var(--shade) 11%, transparent 16%, var(--shine) 34%, transparent 65%, var(--shade)),
    repeating-linear-gradient(var(--shine) 0, transparent var(--rule) var(--spacing-xxs)),
    linear-gradient(var(--cloth), color-mix(in srgb, var(--cloth) 65%, var(--color-surface-stage)));
}
.jacket::after {
  box-shadow: inset 0 0 0 var(--rule) var(--color-hairline);
}
.card {
  position: relative;
  display: flex;
  width: var(--full);
  height: 100%;
  gap: var(--card-gap);
  padding: var(--card-pad);
  overflow: hidden;
  border-radius: 0;
  background: transparent;
}
.card-light {
  opacity: var(--open);
}
.card-cover {
  position: relative;
  flex-shrink: 0;
  align-self: center;
  transform-origin: left center;
  transform: perspective(100cqw) translateX(calc(-1 * var(--spacing-ms) * var(--closed))) rotateY(calc(86deg * var(--closed)));
  opacity: clamp(0, var(--open) * 1.65 - 0.18, 1);
}
.card-details {
  position: relative;
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  padding-top: var(--spacing-xxs);
}
.card-link {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 0;
}
.card-title {
  display: block;
  white-space: nowrap;
  --line: calc(var(--size-touch) * 2.5);
  --scale: 0.76;
  --ink: color-mix(in srgb, var(--color-cloth-ink) 88%, var(--tint));
  color: color-mix(in srgb, var(--ink) calc(100% * var(--closed)), var(--color-ink));
  transform-origin: left center;
  width: calc(100% * var(--open) + var(--line) * var(--closed));
  max-width: calc(var(--line) + max(0%, (var(--open) - 0.55) * 100cqw));
  transform:
    translate(calc((var(--spine) / 2 - var(--start) - var(--rule)) * var(--closed) + var(--lift)), calc(-1 * var(--spacing-grabber) * var(--closed)))
    rotate(calc(90deg * var(--turn)))
    scale(calc(var(--scale) + (1 - var(--scale)) * var(--open) * var(--open)));
}
[data-long] .card-title {
  --line: calc(var(--size-touch) * 3);
  --scale: 0.63;
}
.card-author {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--spacing-xs);
  opacity: clamp(0, var(--open) * 6 - 4.8, 1);
}
.author-line {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-bar {
  margin-top: auto;
  padding-top: var(--spacing-md);
  opacity: clamp(0, var(--open) * 4 - 2.4, 1);
  transform-origin: left;
  transform: scaleX(max(0, 1 - 1.5 * var(--closed)));
}
.card-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-ms);
  row-gap: var(--spacing-xs);
  padding-top: var(--spacing-xs);
}
.prog {
  position: relative;
  top: calc((100% - var(--spacing-ml)) * var(--closed));
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: var(--spacing-xs);
}
.prog > :not(.pct) {
  opacity: clamp(0, var(--open) * 5 - 4, 1);
}
.pct {
  font-size: var(--text-meta);
  color: color-mix(in srgb, var(--color-cloth-ink) calc(100% * var(--closed)), var(--color-ink));
  opacity: clamp(0, var(--open) * 4 - 1, 1);
  transform: translate(calc((var(--spine) / 2 - var(--start) - 50%) * var(--closed) + var(--lift)))
    scale(calc(1 - 0.46 * var(--closed)));
  white-space: nowrap;
}
.started {
  white-space: nowrap;
  opacity: clamp(0, var(--open) * 5 - 4, 1);
}
.rules {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: end;
  justify-content: center;
  padding-bottom: var(--spacing-bar);
  color: var(--color-cloth-ink);
  pointer-events: none;
  opacity: clamp(0, 1 - var(--open) * 4, 1);
  background: linear-gradient(to top, color-mix(in srgb, var(--color-surface-stage) 60%, transparent) var(--spacing-ml), transparent var(--spacing-xxl));
}
.rules::before,
.rules::after {
  content: '';
  position: absolute;
  inset: var(--spacing-sm) 0 auto;
  height: var(--rule);
  background: var(--foil);
  box-shadow: 0 var(--spacing-xs) var(--foil);
}
.rules::after {
  top: auto;
  bottom: var(--spacing-xl);
}
.rules .end {
  position: absolute;
  inset: auto 0 var(--spacing-bar);
  display: block;
  color: var(--color-ink-faint);
  line-height: 1;
  text-align: center;
}
.select-book {
  position: absolute;
  inset: 0 auto 0 calc(-1 * var(--spacing-grabber) / 2);
  width: max(100%, var(--size-touch));
  cursor: pointer;
  border-radius: inherit;
  outline-offset: calc(-1 * var(--spacing-xs));
}
.marks {
  position: relative;
  height: calc(var(--text-meta) * 1.2);
  font-size: var(--text-meta);
  line-height: calc(var(--text-meta) * 1.2);
}
.mark {
  position: absolute;
  bottom: 0;
  color: var(--color-ink-faint);
  white-space: nowrap;
}
.mark.cur {
  left: clamp(calc(var(--cur-w) / 2), var(--at), calc(100% - var(--total-w) - var(--cur-w) / 2 - var(--spacing-xs)));
  transform: translateX(-50%);
}
.mark.total {
  right: 0;
}
.tick {
  position: absolute;
  bottom: calc(-1 * var(--spacing-xs));
  left: var(--at);
  width: var(--stroke-hairline);
  height: var(--spacing-xs);
  background: var(--color-hairline-strong);
  transform: translateX(-50%);
}
.picker {
  position: relative;
  display: flex;
  justify-content: safe center;
  overflow-x: auto;
  margin-bottom: calc(-1 * var(--spacing-ms));
}
.picker button {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  outline-offset: calc(-1 * var(--spacing-xs));
}
.picker button::before {
  content: '';
  width: calc(var(--spacing-sm) + var(--spacing-md) * var(--weight));
  height: var(--spacing-sm);
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-accent) calc(100% * var(--weight)), var(--color-ink-ghost));
}
@container (max-width: 22rem) {
  .stage {
    --card-pad: var(--spacing-ms);
    --card-gap: var(--spacing-sm);
    --size-cover-lg: var(--size-cover-md);
  }
}
@container (max-width: 20.625rem) {
  .stage {
    --card-pad: var(--spacing-bar);
    --card-gap: var(--spacing-sm);
    --size-cover-lg: calc(var(--size-cover-md) - var(--spacing-bar));
  }
  .card-title {
    font-size: var(--text-callout);
  }
}
@media (prefers-reduced-motion: reduce) {
  .card-cover,
  .card-bar,
  .pct,
  .card-author,
  .prog > :not(.pct),
  .started {
    transition: none;
  }
  .card :deep(.fill) {
    transition: none;
  }
}
</style>
