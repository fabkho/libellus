<script setup lang="ts">
import { clothOf, glowOf } from '#layers/ui/app/utils/cloth'
import type { LibraryEntry } from '~/data/library'
import { prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { pageCountOf, progressOf, progressPercentOf } from '~/data/progress'
import type { ReadingGalleryLayout } from '~/stores/readingLayout'
import type { FriendsGroup } from '~/utils/friendsNames'

const props = defineProps<{
  entries: readonly LibraryEntry[]
  layout: ReadingGalleryLayout
  friends?: Readonly<Record<string, FriendsGroup>>
  preview?: boolean
}>()
const emit = defineEmits<{ together: [entry: LibraryEntry] }>()
const scope = computed(() => props.preview ? 'customization' : 'home')
const { t } = useI18n()
const { active, position, widths, moving, bound, offset, go, down, move, up, click, wheel } = useReadingGallery(props)
const stage = useTemplateRef<HTMLDivElement>('stage')
const picker = useTemplateRef<HTMLDivElement>('picker')
const dots = computed(() => props.layout === 'depth' || props.entries.length > 3)
const books = computed(() => props.entries.map((entry, index) => {
  const { title, coverColors } = entry.book
  const progress = progressOf(entry.latestSession)
  const total = pageCountOf(entry)
  const percent = progressPercentOf(progress, total)
  return {
    entry, index,
    percent: percent === null ? null : t('book.progress.percent', { percent }),
    label: t('home.readingPosition', { title, position: index + 1, count: props.entries.length }),
    tint: coverColors ? `rgb(${glowOf(coverColors).a})` : `var(--color-cloth${clothOf(title)})`,
  }
}))

// Only mount cards in the viewport. In Accordion each owns one spine's space plus
// its fraction of the open space; prefix sums keep untouched spines stationary.
const visible = computed(() => {
  const center = bound(position.value)
  const shift = Math.max(0, Math.min(center - 1, props.entries.length - 3))
  let before = 0
  return books.value.flatMap(book => {
    const i = book.index
    const d = offset(i, center)
    const away = Math.abs(d)
    const open = widths.value[i] ?? 0
    const prefix = before
    before += open
    const accordion = props.layout === 'accordion'
    // On a long picker jump, two partly open books can straddle the visible
    // window. Keep the bindings between them until the width hand-off ends.
    const outside = accordion
      ? !open && ((i <= shift - 1 && prefix === 0) || (i >= shift + 3 && prefix >= 0.99999))
      : away >= 1.4
    if (i !== active.value && outside) return []
    const style = {
      '--open': open,
      '--index': i - shift,
      '--before': prefix,
      '--tint': book.tint,
      '--offset': d,
      '--side': Math.max(-1, Math.min(1, i - active.value)),
      '--away': Math.min(1, away),
      '--x': 0.91 * d + 0.058 * Math.sin(Math.PI * d),
      ...(accordion ? {} : { zIndex: Math.round(100 - away * 50) }),
    }
    return [{ ...book, style }]
  })
})

/** The short fan between Accordion's book spines and Gallery's receding covers. */
const layoutSwitch = ref<'to-gallery' | 'to-accordion' | null>(null)
let switchTimer: ReturnType<typeof setTimeout> | undefined
watch(() => props.layout, (next, previous) => {
  if (!previous || next === previous || prefersReducedMotion()) return
  layoutSwitch.value = next === 'depth' ? 'to-gallery' : 'to-accordion'
  clearTimeout(switchTimer)
  switchTimer = setTimeout(() => { layoutSwitch.value = null }, 900)
})
onBeforeUnmount(() => clearTimeout(switchTimer))

function choose(index: number) {
  // The spine button is about to disappear. Keep keyboard focus in the gallery.
  stage.value?.focus({ preventScroll: true })
  go(index)
}

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const targets: Record<string, number> = { ArrowRight: active.value + 1, ArrowLeft: active.value - 1, Home: 0, End: props.entries.length - 1 }
  const target = targets[event.key]
  if (target === undefined) return
  event.preventDefault()
  if (picker.value?.contains(event.target as Node)) {
    go(target)
    picker.value.querySelectorAll('button')[active.value]?.focus({ preventScroll: true })
  } else choose(target)
}

watch(active, index => {
  const row = picker.value
  const dot = row?.children[index] as HTMLElement | undefined
  if (row && dot) row.scrollLeft = dot.offsetLeft - (row.clientWidth - dot.offsetWidth) / 2
}, { flush: 'post' })
</script>

<template>
  <div
    class="gallery"
    :class="[layout, { preview }]"
    :data-many="dots || undefined"
    :data-moving="moving || undefined"
    :data-pair="entries.length === 2 || undefined"
    :data-layout="layout"
    :data-switch="layoutSwitch || undefined"
    :data-testid="`${scope}.readingGallery`"
    data-page-reveal-item
    @keydown="keydown"
  >
    <div
      ref="stage"
      class="stage"
      role="group"
      :aria-label="t('home.reading')"
      tabindex="-1"
      :style="{ '--neighbours': Math.min(2, entries.length - 1), '--pull': bound(position) - position }"
      :data-testid="`${scope}.readingStage`"
      @pointerdown.capture="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
      @lostpointercapture="up"
      @click.capture="click"
      @dragstart.prevent
      @wheel="wheel"
    >
      <div
        v-for="{ entry, index, label, percent, style } in visible"
        :key="entry.id"
        class="book"
        :style="style"
        :data-long="entry.book.title.length > 10 || undefined"
      >
        <div class="jacket">
          <ReadingCard
            class="face"
            :entry="entry"
            :friends="friends?.[entry.book.id]"
            :inert="index !== active"
            :scope="scope"
            :preview="preview"
            :eager="index === active"
            read-together
            @together="emit('together', $event)"
          />
          <!-- The cloth stays dark on paper too. Its tertiary figures need the dark room's ink. -->
          <span
            v-if="layout === 'accordion'"
            class="rules"
            data-theme="dark"
            aria-hidden="true"
          >
            <span
              v-if="percent"
              class="end figures text-meta"
              :data-testid="`${scope}.spinePercent`"
            >{{ percent }}</span>
          </span>
        </div>
        <button
          v-if="index !== active"
          type="button"
          class="select-book"
          :aria-label="label"
          :tabindex="dots ? -1 : 0"
          :data-testid="`${scope}.readingNeighbour`"
          @click="choose(index)"
        />
      </div>
    </div>
    <div
      ref="picker"
      class="picker scrollbar-none"
      :data-testid="`${scope}.readingPicker`"
    >
      <button
        v-for="{ entry, index, label } in books"
        :key="entry.id"
        type="button"
        :aria-label="label"
        :aria-pressed="active === index"
        :tabindex="index === active ? 0 : -1"
        :style="{ '--weight': layout === 'accordion' ? widths[index] : Math.max(0, 1 - Math.abs(offset(index, position))) }"
        :data-testid="`${scope}.readingPick`"
        @click="go(index)"
      />
    </div>
    <span
      class="sr-only"
      role="status"
    >{{ books[active]?.label }}</span>
  </div>
</template>

<style scoped>
.gallery {
  container-type: inline-size;
  margin-inline: calc(-1 * var(--spacing-bar));
}
.gallery.preview { margin-inline: 0; }
.stage {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  isolation: isolate;
  overflow: clip;
  touch-action: pan-y pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
  translate: calc(var(--pull) * 25%) 0;
}
.book {
  position: relative;
  grid-area: 1 / 1;
  min-width: 0;
}
.jacket, .face { height: 100%; }
.select-book {
  position: absolute;
  inset: 0;
  width: 100%;
  cursor: pointer;
  border-radius: inherit;
  outline-offset: calc(-1 * var(--spacing-xs));
}
.picker {
  position: relative;
  display: none;
  justify-content: safe center;
  overflow-x: auto;
  margin-bottom: calc(-1 * var(--spacing-ms));
}
[data-many] .picker { display: flex; }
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

/* The binding and jacket share one clip. The content keeps its open width throughout. */
.book {
  --step: var(--size-touch);
  --spine: calc(var(--step) - var(--spacing-grabber));
  --full: calc(100cqw - var(--neighbours) * var(--step));
  --extra: calc(var(--full) - var(--spine));
  --start: calc(var(--spacing-inset) + var(--size-cover-lg) + var(--spacing-md));
}
.accordion .book {
  --closed: calc(1 - var(--open));
  --turn: calc(var(--closed) * var(--closed) * (3 - 2 * var(--closed)));
  --lift: calc(var(--spacing-lg) * var(--open) * var(--closed));
  --cloth: color-mix(in srgb, var(--tint) 38%, var(--color-cloth2));
  --foil: color-mix(in srgb, var(--color-cloth-ink) 70%, transparent);
  --rule: var(--stroke-hairline);
  width: calc(var(--spine) + var(--extra) * var(--open));
  transform: translateX(calc(var(--index) * var(--step) + var(--before) * var(--extra)));
  border-radius: calc(var(--radius-tail) + (var(--radius-lg) - var(--radius-tail)) * var(--open));
}
.accordion .jacket {
  position: relative;
  border-radius: inherit;
  overflow: clip;
  background: var(--color-surface-raised);
}
.accordion .face {
  width: var(--full);
  background: transparent;
  border-radius: 0;
  box-shadow: none;
}
.accordion .face::after { content: none; }
.accordion .jacket::before, .accordion .jacket::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
}
.accordion .jacket::before {
  opacity: var(--closed);
  --shine: color-mix(in srgb, var(--color-cloth-ink) 9%, transparent);
  --shade: color-mix(in srgb, var(--color-surface-stage) 55%, transparent);
  background:
    linear-gradient(90deg, var(--shade), var(--shine) 7%, var(--shade) 11%, transparent 16%, var(--shine) 34%, transparent 65%, var(--shade)),
    repeating-linear-gradient(var(--shine) 0, transparent var(--rule) var(--spacing-xxs)),
    linear-gradient(var(--cloth), color-mix(in srgb, var(--cloth) 65%, var(--color-surface-stage)));
}
.accordion .jacket::after { box-shadow: inset 0 0 0 var(--rule) var(--color-hairline); }
/* The transparent hit area includes the gap, without making the binding look wider. */
.accordion .select-book {
  left: calc(-1 * var(--spacing-grabber) / 2);
  width: max(100%, var(--size-touch));
}
.rules {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: clamp(0, 1 - var(--open) * 4, 1);
  /* Dim the cloth's highlights just under the small figures, even on a bright cover. */
  background: linear-gradient(to top, color-mix(in srgb, var(--color-surface-stage) 60%, transparent) var(--spacing-ml), transparent var(--spacing-xxl));
}
.rules::before, .rules::after {
  content: '';
  position: absolute;
  inset: var(--spacing-sm) 0 auto;
  height: var(--rule);
  background: var(--foil);
  box-shadow: 0 var(--spacing-xs) var(--foil);
}
.rules::after { top: auto; bottom: var(--spacing-xl); }
.rules .end {
  position: absolute;
  inset: auto 0 var(--spacing-bar);
  display: block;
  color: var(--color-ink-faint);
  line-height: 1;
  text-align: center;
}
.accordion :deep(.card-light) { opacity: var(--open); }
.accordion :deep(.card-cover) {
  transform-origin: left center;
  transform: perspective(100cqw) translateX(calc(-1 * var(--spacing-ms) * var(--closed))) rotateY(calc(86deg * var(--closed)));
  opacity: clamp(0, var(--open) * 1.65 - 0.18, 1);
}
/* Leave the menu's whole hit area clear, not just its three dots. */
.gallery :deep(.card-menu + .card-link) { padding-right: calc(var(--size-touch) - var(--spacing-xs)); }
.accordion :deep(.card-menu + .card-link) { padding-right: calc((var(--size-touch) - var(--spacing-xs)) * var(--open)); }
.accordion :deep(.card-title) {
  --line: calc(var(--size-touch) * 2.5);
  --scale: 0.76;
  --ink: color-mix(in srgb, var(--color-cloth-ink) 88%, var(--tint));
  color: color-mix(in srgb, var(--ink) calc(100% * var(--closed)), var(--color-ink));
  transform-origin: left center;
  width: calc(100% * var(--open) + var(--line) * var(--closed));
  max-width: calc(var(--line) + max(0%, (var(--open) - 0.55) * 100cqw));
  transform: translate(calc((var(--spine) / 2 - var(--start) - var(--rule)) * var(--closed) + var(--lift)), calc(-1 * var(--spacing-grabber) * var(--closed)))
    rotate(calc(90deg * var(--turn))) scale(calc(var(--scale) + (1 - var(--scale)) * var(--open) * var(--open)));
}
.accordion [data-long] :deep(.card-title) { --line: calc(var(--size-touch) * 3); --scale: 0.63; }
/* The German action sometimes needs its own row. Resolve the drop against
   the whole footer so the percentage still lands below the binding rules. */
.accordion :deep(.prog) {
  position: relative;
  top: calc((100% - var(--spacing-ml)) * var(--closed));
}
.accordion :deep(.pct) {
  color: color-mix(in srgb, var(--color-cloth-ink) calc(100% * var(--closed)), var(--color-ink));
  opacity: clamp(0, var(--open) * 4 - 1, 1);
  transform: translate(calc((var(--spine) / 2 - var(--start) - 50%) * var(--closed) + var(--lift)))
    scale(calc(1 - 0.46 * var(--closed)));
}
.accordion :deep(.card-author) { opacity: clamp(0, var(--open) * 6 - 4.8, 1); }
.accordion :deep(.card-bar) {
  opacity: clamp(0, var(--open) * 4 - 2.4, 1);
  transform-origin: left;
  transform: scaleX(max(0, 1 - 1.5 * var(--closed)));
}
.accordion :deep(.card-menu), .accordion :deep(.card-action), .accordion :deep(.prog > :not(.pct)) {
  opacity: clamp(0, var(--open) * 5 - 4, 1);
}

.depth .stage {
  perspective: 200cqw;
  --peek: var(--spacing-xl);
  --edge: var(--peek);
}
/* On the raised preview surface, the deep black page shadow reads as a cut-out block;
   a softer stage-tinted shadow keeps the depth while fitting the card behind it. */
.gallery.preview.depth :deep(.face) {
  box-shadow: 0 12px 28px color-mix(in srgb, var(--color-surface-stage) 24%, transparent);
}
@container (min-width: 19rem) {
  .depth[data-pair] .stage { --edge: var(--spacing-bar); }
  .depth[data-pair] .book:first-child { margin-left: var(--edge); }
  .depth[data-pair] .book:last-child { margin-right: var(--edge); }
}
.depth .book {
  margin-inline: var(--peek);
  transform: translate3d(calc(var(--x) * 100%), 0, calc(-30cqw * var(--away)))
    rotateY(calc(var(--offset) * -30deg)) scale(calc(1 - 0.08 * var(--away)));
  opacity: calc(1 - var(--away) * 0.22);
}
/* The layout switch: cards fan out of the spines into the receding Gallery,
   and gather back into the Accordion binding without a page jump. */
.gallery[data-switch='to-gallery'] .book {
  animation: layout-to-gallery var(--duration-unfold) var(--ease-sheet) both;
  animation-delay: calc(var(--away, 0) * var(--duration-instant));
}
.gallery[data-switch='to-accordion'] .book {
  animation: layout-to-accordion var(--duration-unfold) var(--ease-sheet) both;
  animation-delay: calc(var(--away, 0) * var(--duration-instant));
}
@keyframes layout-to-gallery {
  0% {
    opacity: 0.2;
    filter: blur(1px);
    transform: translate3d(calc(var(--offset, 0) * 16cqw), 0, -40cqw)
      rotateY(calc(var(--offset, 0) * -56deg))
      scale(calc((0.55 + 0.35 * var(--open, 0)) * 0.9));
  }
  100% {
    opacity: calc(1 - var(--away, 0) * 0.22);
    filter: blur(0);
    transform: translate3d(calc(var(--x, 0) * 100%), 0, calc(-30cqw * var(--away, 0)))
      rotateY(calc(var(--offset, 0) * -30deg)) scale(calc(1 - 0.08 * var(--away, 0)));
  }
}
@keyframes layout-to-accordion {
  0% {
    opacity: 0.35;
    filter: blur(0.75px);
    transform: translateX(calc(var(--index, 0) * var(--step) + var(--before, 0) * var(--extra) - var(--side, 0) * 5cqw))
      perspective(700cqw) translateZ(-40cqw) rotateY(calc(var(--side, 0) * -32deg))
      scale(calc(0.8 + 0.08 * var(--open, 0)));
  }
  100% {
    opacity: 1;
    filter: blur(0);
    transform: translateX(calc(var(--index, 0) * var(--step) + var(--before, 0) * var(--extra)))
      perspective(700cqw) translateZ(0) rotateY(0deg) scale(1);
  }
}
.depth :deep(.card-details) { opacity: clamp(0, 1.3 - var(--away) * 1.75, 1); }
.depth :deep(.card-cover) {
  /* On the left the jacket peeks out at the right edge instead. */
  transform: translateX(calc(clamp(0, -2 * var(--offset) - 1, 1) * (100cqw - var(--peek) - var(--edge) - 2 * var(--spacing-inset) - 100%)));
}

/* At narrow measures give the progress action a line of its own if it needs one. */
.gallery :deep(.card-footer) { flex-wrap: wrap; row-gap: var(--spacing-xs); }
.gallery :deep(.card-action) { margin-left: auto; }
@container (min-width: 19rem) {
  .accordion :deep(.card-title) { display: block; white-space: nowrap; }
}
@container (max-width: 22rem) {
  .book { --size-cover-lg: var(--size-cover-md); }
}
@container (max-width: 19rem) {
  /* Large text: keep the full card and tap alternatives, without squeezing the title between spines. */
  .gallery .picker { display: flex; }
  .gallery .book:has(.select-book) { display: none; }
  .gallery .book {
    --full: 100cqw;
    --open: 1 !important;
    --away: 0 !important;
    --offset: 0 !important;
    width: 100%;
    margin: 0;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .gallery[data-switch] .book { animation: none; }
}
</style>
