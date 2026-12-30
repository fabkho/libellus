<script setup lang="ts">
// "Read in <year>: N" (D's tally): the year's label over tally marks — one
// stroke per finished read, every fifth followed by a gap — and the count large
// on the right. Counts finished sessions with an end date in the year, re-reads
// included (data/library.ts, `readInYear`). A new mark (a Finish) lights up
// in the lamp colour and settles into the row (docs/MOTION.md).
import { numberFormat } from '~/utils/intl'
import { yearlyGoalCaption } from '~/utils/readingGoalSurfaces'
import { pageRevealActive } from '~/utils/pageReveal'

const props = defineProps<{ year: number; count: number | null; goalBooks?: number | null }>()
const emit = defineEmits<{ open: [] }>()
const { t, locale } = useI18n()

/** Books read this year: the strip opens them (HomeTallySheet). None, or not counted yet: it only says so. */
const opens = computed(() => Boolean(props.count))

/** A yearly goal only shows beside the year it belongs to, and never as an empty zero-state. */
const goal = computed(() => yearlyGoalCaption(props.count, props.goalBooks))
const goalCaption = computed(() => {
  const state = goal.value
  const goalBooks = props.goalBooks
  if (!state || goalBooks == null) return null
  if (state.state === 'met') return t('home.tallyGoal.met')
  return t('home.tallyGoal.progress', {
    goal: numberFormat(locale.value).format(goalBooks),
    remaining: numberFormat(locale.value).format(state.remaining),
  }, goalBooks)
})
const label = computed(() => {
  const state = goal.value
  const goalBooks = props.goalBooks
  if (!state || goalBooks == null) {
    return props.count === null ? t('home.readIn', { year: props.year }) : t('home.readInLabel', { year: props.year, count: props.count })
  }
  if (state.state === 'met') return t('home.tallyGoal.metLabel', { year: props.year, count: props.count })
  return t('home.tallyGoal.progressLabel', {
    year: props.year,
    count: props.count,
    goal: numberFormat(locale.value).format(goalBooks),
    remaining: numberFormat(locale.value).format(state.remaining),
  }, goalBooks)
})

// Only a mark added to a count already shown lights up; the first count to
// arrive just appears.
const motion = ref<'tick' | 'none'>('none')
watch(
  () => props.count,
  (_, before) => (motion.value = before === null ? 'none' : 'tick'),
  { flush: 'pre' },
)
</script>

<template>
  <!-- With Books read this year the whole strip is one tap target; with none there is nothing to open. -->
  <!-- The strip's marker sits on a stable wrapper: the root itself changes between a button and a
       section when the count arrives, and that swap must not start a second entrance. -->
  <div data-page-reveal-item>
    <component
      :is="opens ? 'button' : 'section'"
      :type="opens ? 'button' : undefined"
      :aria-haspopup="opens ? 'dialog' : undefined"
      class="flex w-full items-center justify-between gap-md border-y-(length:--stroke-hairline) border-hairline-strong py-ms text-left"
      :class="opens && '-mx-sm px-sm active:bg-fill-strong'"
      :aria-label="label"
      data-testid="home.tally"
      @click="opens && emit('open')"
    >
      <div class="flex min-w-0 flex-col gap-ms">
        <span
          class="text-body text-ink-muted"
          data-testid="home.tallyLabel"
        >{{ t('home.readIn', { year }) }}</span>
        <Transition :name="pageRevealActive ? 'none' : 'goal'">
          <span
            v-if="goalCaption"
            class="text-footnote text-ink-muted"
            data-testid="home.tallyGoal"
            :data-goal-state="goal?.state"
            data-page-reveal-item
          >{{ goalCaption }}</span>
        </Transition>
        <!-- The caption's line is held even with no goal (the same quiet blank line), so the tally
             marks and everything below the strip move nothing when the caption arrives. -->
        <div
          v-if="!goalCaption"
          class="h-(--text-footnote--line-height)"
          aria-hidden="true"
        />
        <TransitionGroup
          v-show="count"
          :name="motion"
          tag="span"
          class="ticks"
          aria-hidden="true"
          data-testid="home.ticks"
        >
          <span
            v-for="n in count ?? 0"
            :key="n"
            class="tick"
            :class="{ fifth: n % 5 === 0 }"
          />
        </TransitionGroup>
      </div>
      <!-- One space between the label and the count, which are two words of the one name ("Read in 2026: 1"): drawn
           with nothing between them, inline text reads as a single word ("Read in 20261"), which no name contains.
           A flex item of white space alone is not rendered, so nothing moves. -->
      {{ ' ' }}
      <span class="flex shrink-0 items-center gap-xs">
        <span
          class="text-figure text-ink tabular-nums"
          data-testid="home.tallyCount"
        >{{ count ?? '–' }}</span>
        <UiIcon
          v-if="opens"
          name="chevron"
          :size="15"
          class="text-ink-ghost"
        />
      </span>
    </component>
  </div>
</template>

<style scoped>
.ticks {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  row-gap: var(--spacing-sm);
}

.tick {
  width: var(--stroke-rule);
  height: var(--spacing-md);
  background: var(--color-accent);
  opacity: 0.85;
}

/* A new mark: fades in full lamp with its glow, then settles to the others. */
.tick-enter-active {
  animation: tick-light calc(2 * var(--duration-sheet)) var(--ease-standard) both;
}

@keyframes tick-light {
  from {
    opacity: 0;
    box-shadow: 0 0 var(--spacing-sm) var(--color-accent-soft);
  }
  40% {
    opacity: 1;
    box-shadow: 0 0 var(--spacing-sm) var(--color-accent);
  }
  to {
    opacity: 0.85;
    box-shadow: 0 0 0 var(--color-accent);
  }
}

/* Quiet arrival: fade and rise the last `xs` (docs/MOTION.md). */
.goal-enter-active {
  animation: goal-caption-in var(--duration-standard) var(--ease-standard) both;
}
@keyframes goal-caption-in {
  from {
    opacity: 0;
    transform: translateY(var(--spacing-xs));
  }
}

/* Reduce Motion: no wait and nothing travels; main.css cuts the animation to its end. */
@media (prefers-reduced-motion: reduce) {
  .goal-enter-active {
    animation-delay: 0s;
  }
}

.tick.fifth {
  margin-right: var(--spacing-xs);
}
</style>
