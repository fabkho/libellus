<script setup lang="ts">
// **One card, two screens** (owner's decision, `docs/proposals/home-card-mocks-2026-11-15.md`, state L; V2 shape `docs/prototypes/home-card/v2-hierarchy.html`, PR #569): cover with glow, serif title, author; then the bar carrying the book's own two numbers — page reached pinned over the tip of the fill, total flush with the right end — as bare numerals; below it the whole percent at 20 px ink with a quiet Update opening the Update progress sheet (#68, round #65 direction D), nothing on the card editing by itself. After a save the percent is followed by what changed ("+24") and Update gives way to Undo for 5 s; at the last page the bar is full, the numbers go ("The end.") and Finish (lit) opens the Finish sheet.
// A read kept in percent, or a page of an edition with no page count, has no numbers on the bar: the percent (or the place in words) stands alone. **The screens differ in exactly one input**: the Library's `since` line in the slot the removed pace line held above the bar (`null` on Home), its own cover width (`md`; the card's `lg` is Home's) and its own test-id prefix. Nothing else branches on the screen: the Library loses its one-tap Finish deliberately, since finishing goes through the read's own action since #68.
// The cover and the title open the Book (owner-gated detail sheet inside the shell, the page otherwise) from the touch-down. A quiet mark beside the author when its ebook is on this device (#131, EbooksMark).
import type { LibraryEntry } from '~/data/library'
import { pageCountOf, progressFraction, progressOf, progressReachedEnd } from '~/data/progress'
import { BookLink } from '#components'
import { useBookStore } from '~/stores/book'
import { useReadingStore } from '~/stores/reading'
import type { FriendsGroup } from '~/utils/friendsNames'
import { canReadTogether } from '~/utils/buddyEntry'
// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const props = withDefaults(
  defineProps<{
    entry: LibraryEntry
    eager?: boolean
    /** The followed members reading the same Book now (social v2a, FriendsAlsoAvatars), on the cover's lower edge. Home only. */
    friends?: FriendsGroup | null
    /** The Library's own line above the bar ("Since 3 Nov · day 12"); `null` on Home, which has no such line. */
    since?: string | null
    /** The cover's width: the Library's design constant is `md`, Home's `lg`. */
    cover?: 'lg' | 'md'
    /** The Library's compact density: Home's card height with the since line, tighter gaps and padding; never on Home. */
    compact?: boolean
    scope?: 'home' | 'library' | 'customization'
    /** Show the real book and progress without navigation, menus or reading actions. */
    preview?: boolean
    /** Whether this screen carries the card's Read together menu (Home's ⋯): the Library has no such menu, and the card
     *  still refuses it on a Manual book (`canReadTogether`), which has no Catalogue work to share. */
    readTogether?: boolean
  }>(),
  { friends: null, since: null, cover: 'lg', compact: false, scope: 'home', readTogether: false },
)

const emit = defineEmits<{ together: [entry: LibraryEntry] }>()

const { t, n } = useI18n()
// Buddy reads: the "..." (Read together) is on a card of a Catalogue Book, on a screen that has the menu (Home);
// a Manual book cannot be read together.
const together = computed(() => !props.preview && props.readTogether && canReadTogether(props.entry.book))
const books = useBookStore()
const bookPath = computed(() => `/book/${props.entry.book.id}`)
const bookLink = computed(() => props.preview ? {} : {
  to: bookPath.value,
  onPress: () => books.prefetch(props.entry.book.id),
})
const reading = useReadingStore()
// Updating and finishing work offline too: they wait to sync (#93).
const text = useProgressText()
const progress = computed(() => progressOf(props.entry.latestSession))
// The member's own total when she set one (#60), else the edition's.
const pageCount = computed(() => pageCountOf(props.entry))
const words = computed(() => text(progress.value, pageCount.value))
const atEnd = computed(() => progressReachedEnd(progress.value, pageCount.value))
const authorLine = computed(() => formatAuthors(props.entry.book.authors, t('common.etAl')))
// The bar carries the book's own two numbers while there is a point to pin them to: a page of an edition whose length the card knows. A read kept in percent, or a page of an edition without a page count, has neither a total to measure against nor a place on the bar to mark, so the bar is bare and the fact below says it.
// At the last page the bar is full and "The end." says it, so the numbers go (V2's two deliberate end states).
const marks = computed(() => {
  const now = progress.value
  return !!now && 'page' in now && !!pageCount.value && !atEnd.value
})
// The two bare numerals: the same figures the sentences use (the locale's grouping and its digits), so "1.234" in German
// reads as it does everywhere else on the card, without the "p." and the "of" that no longer fit.
const currentText = computed(() => (progress.value && 'page' in progress.value ? n(progress.value.page) : '0'))
const totalText = computed(() => (pageCount.value ? n(pageCount.value) : ''))
// Where the current page's label is pinned: over the tip of the fill, as a share of the bar. The CSS clamps it so it is
// never drawn off the card at 0 % nor over the total near the end (the tick below it stays on the tip either way).
const marksAt = computed(() => `${Math.round(progressFraction(progress.value, pageCount.value) * 100)}%`)
// A whole percent, from the same progress the card has: null when it cannot be known (a page without a page count) and when
// the place is already a percent — "45 %" says it once, and one fact below the bar is enough.
const percentText = computed(() =>
  words.value.percent === null || 'percent' in (progress.value ?? {}) ? null : t('book.progress.percent', { percent: words.value.percent }),
)
// The place, big, when it is the card's one fact: a read kept in percent ("45 %"). A page of an edition without a page
// count stays at the caption's size, as it reads today.
const bigWords = computed(() => !percentText.value && !!progress.value && 'percent' in progress.value)
// What the bar says to a screen reader: the percent first, then the place when it is a page. The bar's own numbers are
// bare, so this sentence is where the whole fact is said aloud, and it must not lose the place.
const barValue = computed(() => (percentText.value ? `${percentText.value} · ${words.value.value}` : words.value.value))

// This card's last save, while Undo is on offer.
const undo = computed(() => (!props.preview && reading.progressUndo?.entryId === props.entry.id ? reading.progressUndo : null))
const gain = computed(() => {
  const by = undo.value?.gain
  if (!by) return null
  const key = by.amount > 0 ? (by.unit === 'page' ? 'gainPages' : 'gainPercent') : by.unit === 'page' ? 'lossPages' : 'lossPercent'
  return t(`book.progress.${key}`, { count: n(Math.abs(by.amount)) })
})

/** What the card's one button does now: Finish at the last page, Undo right after a save, else Update. */
const action = computed(() => (atEnd.value ? 'finish' : undo.value ? 'undo' : 'update'))
function act() {
  if (action.value === 'finish') reading.openFinish(props.entry)
  else if (action.value === 'undo') void reading.undoProgress()
  else reading.openProgress(props.entry)
}
</script>

<template>
  <article
    class="relative flex gap-md overflow-hidden rounded-lg bg-surface-raised p-inset shadow-raised edge-faint"
    :data-density="compact ? 'compact' : undefined"
    :data-testid="`${scope}.readingCard`"
  >
    <UiAmbient
      class="card-light"
      :colors="entry.book.coverColors"
      shape="card"
    />
    <!-- The cover is centred in the card's height, not pinned to its top: the owner's requirement is the same space
         above and below it. The prototype pinned it (`align-self: flex-start`, card.css `.coverwrap`) because there its
         text column is shorter than the cover, so the two looked the same; here the column is usually taller (the
         since line, the bar, the percent, the action), and a pinned cover left all the slack at the bottom. -->
    <div
      class="card-cover relative shrink-0 self-center"
      :data-testid="`${scope}.readingCardCover`"
    >
      <component
        :is="preview ? 'div' : BookLink"
        v-bind="bookLink"
        class="entry-book relative block"
        :tabindex="preview ? undefined : -1"
        aria-hidden="true"
      >
        <UiBookCover
          :title="entry.book.title"
          :authors="entry.book.authors"
          v-bind="coverImage(entry.book, cover, coverHosts)"
          :thumbhash="entry.book.coverThumbhash"
          :colors="entry.book.coverColors"
          :size="cover"
          glow
          :eager="eager"
        />
      </component>
      <!-- Beside the cover's link, not in it: a button inside a link is not a thing. -->
      <FriendsAlsoAvatars
        v-if="friends?.members.length"
        :members="friends.members"
        :more="friends.more"
        kind="reading"
        :testid="`${scope}.readingWith`"
        class="absolute bottom-xs left-1/2 z-10 flex -translate-x-1/2 [--friends-ring:var(--color-surface-raised)]"
      />
    </div>
    <div class="card-details relative flex min-w-0 flex-1 flex-col pt-xxs">
      <!-- Buddy reads: the card's small menu (Read together). At the corner, a button of its own, beside the title's link, never inside it. -->
      <button
        v-if="together"
        type="button"
        class="card-menu absolute -top-xs -right-xs z-10 flex size-(--size-touch) items-center justify-center text-ink-faint hover:text-ink"
        aria-haspopup="dialog"
        :aria-label="t('together.entry.moreLabel', { title: entry.book.title })"
        :data-testid="`${scope}.together.more`"
        @click="emit('together', entry)"
      >
        <UiIcon
          name="more"
          :size="20"
        />
      </button>
      <component
        :is="preview ? 'div' : BookLink"
        v-bind="bookLink"
        class="card-link entry-book flex flex-col gap-xs"
        :class="together && 'pr-ml'"
        :data-testid="`${scope}.entry`"
      >
        <!-- One line, cut with an ellipsis, so every card is the same height (the owner's requirement): a wrapped title
             grew the card, and the cover then sat centred in the taller one. `title-wrap` rather than `truncate` because
             it keeps the accessibility rule for large text — at 22rem or less (200 % text on a phone) a title may take a
             second line so it is not lost to "The Left Hand of …" (docs/ACCESSIBILITY.md, Text size: the Home card's
             lines wrap there). That growth belongs to the text setting, not to the usual case. The prototype allowed two
             lines unconditionally (card.css `.title`, `-webkit-line-clamp: 2`). -->
        <span
          class="card-title book-title title-wrap text-book-title"
          :data-testid="`${scope}.entryTitle`"
        >{{ entry.book.title }}</span>
        <span class="card-author flex min-w-0 items-center gap-xs">
          <span class="truncate text-body text-ink-muted">{{ authorLine }}</span>
          <EbooksMark
            :entry="entry"
            :testid="`${scope}.ebookMark`"
          />
        </span>
      </component>
      <!-- The Library's own line, in the slot the pace line held until V2 retired it (`null` on Home, which has none). -->
      <span
        v-if="since"
        class="card-since figures mt-sm text-meta text-ink-faint wrap-anywhere"
        :data-testid="`${scope}.entrySince`"
      >{{ since }}</span>
      <div class="card-bar mt-auto pt-md">
        <!-- The bar's own numbers (V2, docs/prototypes/home-card/v2-hierarchy.html): the page reached pinned over the tip
             of the fill, the book's total flush with the bar's right end, and a hairline tick joining the first to the bar.
             Bare numerals in mono, so every language says them the same and no phrase has a row to itself. -->
        <!-- The whole fact is said aloud by the bar itself (`aria-valuetext`: "42 % · p. 126 of 300"), so the bare
             numerals are for the eye only and are not read out a second time. -->
        <div
          v-if="marks"
          class="marks"
          aria-hidden="true"
          :style="{ '--at': marksAt, '--cur-w': `${currentText.length}ch`, '--total-w': `${totalText.length}ch` }"
        >
          <span
            class="mark cur figures"
            :data-testid="`${scope}.progressValue`"
          >{{ currentText }}</span>
          <span
            class="mark total figures"
            :data-testid="`${scope}.progressTotal`"
          >{{ totalText }}</span>
          <span class="tick" />
        </div>
        <UiProgress
          :fraction="progressFraction(progress, pageCount)"
          :label="t('book.progress.label')"
          :value-text="barValue"
          :class="marks && 'mt-xs'"
          :data-testid="`${scope}.progressBar`"
        />
      </div>
      <div class="card-footer flex items-center justify-between gap-ms pt-xs">
        <p
          class="prog text-meta wrap-anywhere"
          :data-testid="`${scope}.progress`"
        >
          <span
            v-if="atEnd"
            class="text-body text-ink"
            :data-testid="`${scope}.theEnd`"
          >{{ t('book.progress.theEnd') }}</span>
          <template v-else>
            <!-- The percent alone under the bar, at 20 px ink: the bar's two numbers say the place, so this line says how
                 far, once. A read kept in percent has no numbers on the bar, so the percent itself is the card's one fact
                 and takes that size. "The end." stands in for it at the last page. -->
            <span
              v-if="percentText"
              class="pct figures"
              :data-testid="`${scope}.progressPercent`"
            >{{ percentText }}</span>
            <span
              v-else
              class="figures"
              :class="bigWords ? 'pct' : progress ? 'text-ink-muted' : 'text-ink-faint'"
              :data-testid="`${scope}.progressValue`"
            >{{ words.value }}</span>
            <!-- What the save changed, in the lamp colour, an aside just after the fact. -->
            <span
              v-if="gain"
              class="figures text-accent-ink"
              :data-testid="`${scope}.progressGain`"
            >{{ gain }}</span>
          </template>
        </p>
        <!-- One button that turns into the next (Update, Undo, Finish) rather than three that take
             turns: the sheet gives focus back to Update when it closes, and the same element, now
             Undo, keeps it instead of focus falling to the page. -->
        <UiButton
          v-if="!preview"
          class="card-action"
          :tone="action === 'finish' ? 'primary' : action === 'undo' ? 'plain' : 'quiet'"
          size="sm"
          :class="action === 'undo' && '-mr-sm'"
          :disabled="action === 'undo' && reading.undoBusy"
          :aria-label="action === 'undo' && gain ? t('book.progress.undoLabel', { change: gain }) : undefined"
          :data-testid="`${scope}.${action}`"
          @click="act"
        >
          <UiIcon
            v-if="action === 'finish'"
            name="check"
            :size="15"
            bold
          />
          {{ action === 'finish' ? t('book.finish') : action === 'undo' ? t('book.progress.undo') : t('book.progress.updateShort') }}
        </UiButton>
      </div>
      <!-- Said once a save lands, as a toast would show it: what changed, and that Undo is there. -->
      <span
        v-if="!preview"
        class="sr-only"
        role="status"
      >{{ gain ? t('book.progress.saved', { change: gain }) : '' }}</span>
    </div>
  </article>
</template>

<style scoped>
/* V2's bar numbers (docs/prototypes/home-card/v2-hierarchy.html; docs/proposals/home-card-mocks-2026-11-15.md
   tells how it was measured). Mono tabular numerals at 10 px on a 13 px strip above the bar: the page reached
   centred over the tip of the fill, the book's total flush with the bar's right end, and a 0.5 px hairline tick
   joining the first to the bar's top edge. Both are `--color-ink-faint`, which the contrast table in
   docs/ACCESSIBILITY.md already holds in both rooms; the whole fact, with its "of", is the bar's aria-valuetext. */
.marks {
  position: relative;
  height: 13px;
  font-size: 10px;
  line-height: 13px;
}

.mark {
  position: absolute;
  bottom: 0;
  color: var(--color-ink-faint);
  white-space: nowrap;
}

/* Centred on the fill's tip, but never off the card at the start (clamped to half its own width) and never drawn
   over the total at the end (clamped to leave it its room and a gap). The widths are exact: both marks are mono
   tabular and the template gives each its length in `ch`, which is one digit's advance in that font. */
.mark.cur {
  left: clamp(calc(var(--cur-w) / 2), var(--at), calc(100% - var(--total-w) - var(--cur-w) / 2 - var(--spacing-xs)));
  transform: translateX(-50%);
}

.mark.total {
  right: 0;
}

/* The tick under the tip: 0.5 px, 4 px tall, ending exactly on the bar's top edge. It stays on the tip even when
   the label above it has been clamped away from the end. */
.tick {
  position: absolute;
  bottom: -4px;
  left: var(--at);
  width: 0.5px;
  height: 4px;
  background: var(--color-hairline-strong);
  transform: translateX(-50%);
}

/* The percent under the bar, alone: 20 px ink, the card's one large number (the prototype's `.pct`). */
.pct {
  font-size: 20px;
  line-height: 24px;
  letter-spacing: -0.02em;
  color: var(--color-ink);
  white-space: nowrap;
}

/* The fact and, after it, what the save changed: one baseline, a small gap (the prototype's `.prog`). */
.prog {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
}

/* Compact (the Library's card): Home's 151 px card height at its lg cover and padding, with the since line
   kept — 12 px padding and gaps, the since line right under the author, the bar closer and the action a
   little narrower so 320 px in German still fits one line (its footer stays one row, the cover centred). */
[data-density='compact'] {
  min-height: calc(var(--size-cover-lg) * 1.5 + 2 * var(--spacing-inset));
  gap: var(--spacing-ms);
  padding: var(--spacing-ms);
}
[data-density='compact'] .card-since {
  margin-top: var(--spacing-xxs);
}
[data-density='compact'] .card-bar {
  padding-top: var(--spacing-xs);
}
[data-density='compact'] .card-footer {
  gap: var(--spacing-xs);
  padding-top: var(--spacing-xs);
}
[data-density='compact'] .card-action {
  padding-inline: var(--spacing-sm);
}
</style>
