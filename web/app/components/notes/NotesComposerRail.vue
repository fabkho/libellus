<script setup lang="ts">
// The composer rail (docs/plans/composer-rail.md, mock: docs/prototypes/composer-rail/): **one** fixed 34 px row above the capsule,
// where the page-reference chips lead and the tool chips follow — `PageRefStrip`'s preview strip and `UiComposer`'s chips collapsed
// into a single line, so the capsule's place never changes and no second row ever stacks over it. It sits in the new-note composer
// only (the edit bar stays a compact capsule) and it is **always there**, because the tools live in it: a reference chip enters at the
// head and pushes its siblings, and leaves when its reference is edited out of the draft — no reserved slot, no placeholder.
//
// **The reference chips are labels, not buttons.** Each is `components/notes/PageRef.vue` inside a quiet fill pill of rail height —
// the thread's own chip: words in sans medium, digits in mono, muted ink, no ring, no tap, no × — showing what the draft holds (`utils/pageRefs.ts`,
// read only: the textarea is never rewritten, duplicates stay). Removal is editing the draft. Their identities survive the typing
// (`utils/pageRefChips.ts`): `S. 1` becoming `S. 120` is one chip growing its words, never a remount per keystroke.
//
// **The tool chips** are the base's `UiComposerChip` (glass pill, 34 px, the finger's 44 around it): Photo, GIF, Spoiler in that
// order, visible EN/DE words with accessible names that contain them (WCAG 2.5.3, Label in Name). Spoiler is a real toggle
// (`aria-pressed`, a visible active state) over the per-draft flag the page sends with the next note. The actions go out as emits
// (`photo`, `gif`, `update:spoiler`), so a future *Scan page* chip joins this same rail through the `tools` slot without a new row.
//
// **Motion** (docs/MOTION.md, owner's emphasis): one `<TransitionGroup>` over the rail's children — enter over `standard`, leave over
// the shorter `exit`, and a real FLIP move (`move` class on `transform`) for every sibling a chip's coming or going shifts, including
// the tool chips: a recognised reference slides its neighbours along instead of snapping them. The rail's 34 px height never animates
// (the capsule beneath it stands still through all of it), and Reduce Motion resolves every transition at once through `main.css`.
//
// **The announcement, for a screen reader** (`role="status"`, `aria-live="polite"`), is `PageRefStrip`'s unchanged: the recognised
// references in words, spoken only when the **set** changes and debounced about half a second (`utils/pageRefAnnounce.ts`), never per
// keystroke. It is the one thing always in the page: when the draft holds no reference, "Nothing recognised" has to be said somewhere.
//
// **Overflow is horizontal**: one flex row, never wrapped, never taller; when the chips together exceed the row it scrolls sideways
// (`scrollbar-none`, keyboard/focus scrolling kept) and fades at the trailing edge — tools past the edge stay reachable by scrolling,
// never pinned or collapsed.
import { findPageRefs, type PageRef } from '~/utils/pageRefs'
import { refChips, type RefChip } from '~/utils/pageRefChips'
import { pageRefNames, pageRefSetChanged } from '~/utils/pageRefAnnounce'

const draft = defineModel<string>('draft', { required: true })
/** The per-draft Spoiler flag: sent with the next note, reset by the page after a send. */
const spoiler = defineModel<boolean>('spoiler', { default: false })

const emit = defineEmits<{
  /** The Photo chip: the page opens its file input. */
  photo: []
  /** The GIF chip: the page opens the GIF picker. */
  gif: []
}>()

defineSlots<{
  /** More tool chips after Spoiler (a future *Scan page*); they join the same row and the same transitions. */
  tools?: () => unknown
}>()

const { t } = useI18n()

// ------------------------------------------------------------------ the reference chips (stable identities)

/** The chips of this moment: every reference the draft holds, in its order, each with the id it kept while she typed. */
const chips = ref<RefChip[]>([])
let serial = 0
const allocate = () => `ref:${++serial}`
watch(
  () => draft.value,
  () => {
    chips.value = refChips(chips.value, findPageRefs(draft.value), allocate)
  },
  { immediate: true },
)

// ------------------------------------------------------------------ the announcement (PageRefStrip's, unchanged)

/** How long the announcement waits for the typing to settle (about half a second): one breath for one reference. */
const ANNOUNCE_MS = 500

/** The set last said, and what was said of it. `pageRefSetChanged` keeps the two the only reason to speak again. */
const said = ref<PageRef[]>([])
const announcement = ref('')
let timer: ReturnType<typeof setTimeout> | undefined

watch(
  () => draft.value,
  () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      const now = findPageRefs(draft.value)
      if (!pageRefSetChanged(said.value, now)) return
      said.value = now
      const names = pageRefNames(now, (key, params) => t(key, params ?? {}))
      announcement.value = names.length > 0 ? t('notes.pageRefStrip.announce', { names: names.join(', ') }) : t('notes.pageRefStrip.announceNone')
    }, ANNOUNCE_MS)
  },
  { immediate: true },
)

onUnmounted(() => {
  if (timer !== undefined) clearTimeout(timer)
})

// ------------------------------------------------------------------ overflow and the trailing fade

const scroller = ref<HTMLElement | null>(null)
/** The row is wider than the rail: it scrolls, and the trailing edge fades. */
const overflowing = ref(false)

function measure() {
  const el = scroller.value
  overflowing.value = !!el && el.scrollWidth > el.clientWidth + 1
}

onMounted(() => {
  measure()
  const observer = new ResizeObserver(measure)
  if (scroller.value) observer.observe(scroller.value)
  onBeforeUnmount(() => observer.disconnect())
})
watch(chips, () => nextTick(measure))
</script>

<template>
  <div>
    <!-- What the rail recognised, in words: always in the page, polite, and the only voice of the strip (the chips change per keystroke). -->
    <p class="sr-only" role="status" aria-live="polite" data-testid="notesThread.rail.status">{{ announcement }}</p>
    <!-- One row, 34 px, forever: references lead, tools follow, everything scrolls sideways when it must. `tabindex="0"` keeps the
         row keyboard-scrollable (a focusable scroll region) once the chips exceed it; the buttons inside keep their own tab stops. -->
    <div
      ref="scroller"
      class="rail scrollbar-none"
      :class="overflowing && 'is-overflowing'"
      tabindex="0"
      role="group"
      :aria-label="t('notes.rail.label')"
      data-testid="notesThread.rail"
    >
      <TransitionGroup tag="div" name="rail-chip" class="rail-row" :appear="false">
        <span v-for="chip in chips" :key="chip.id" class="ref-pill">
          <!-- The thread's own chip, unchanged inside the pill: its words, and its localised name ("page 120", "pages 120 to 125"). -->
          <NotesPageRef :page-ref="chip.ref" :data-chip-id="chip.id" data-testid="notesThread.rail.ref" />
        </span>
        <UiComposerChip key="tool-photo" :label="t('notes.rail.photoLabel')" data-testid="notesThread.rail.photo" @click="emit('photo')">
          <template #icon>
            <!-- The mock's picture glyph (the base has no image icon); 16 px, the chip's own icon size. -->
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="4" y="5" width="16" height="14" rx="2" />
              <circle cx="9" cy="10" r="1.5" />
              <path d="M5 17l4.5-4.5 3 3L15.5 11l3.5 4" />
            </svg>
          </template>
          {{ t('notes.rail.photo') }}
        </UiComposerChip>
        <UiComposerChip key="tool-gif" mono :label="t('notes.rail.gifLabel')" data-testid="notesThread.rail.gif" @click="emit('gif')">{{ t('notes.rail.gif') }}</UiComposerChip>
        <!-- Spoiler is a toggle: pressed is on (`aria-pressed`), and the chip shows it in ink — the flag rides with the next note. -->
        <UiComposerChip
          key="tool-spoiler"
          :label="t('notes.rail.spoilerLabel')"
          :aria-pressed="spoiler"
          :class="spoiler && 'is-on'"
          data-testid="notesThread.rail.spoiler"
          @click="spoiler = !spoiler"
        >
          {{ t('notes.rail.spoiler') }}
        </UiComposerChip>
        <slot name="tools" />
      </TransitionGroup>
    </div>
  </div>
</template>

<style scoped>
/* The rail: exactly one 34 px row above the capsule (the mock's `composer .rail`), margins its own. The row's height is fixed and
   nothing here animates it — the capsule beneath never moves, whatever the chips do. */
.rail {
  display: flex;
  align-items: center;
  height: 34px;
  margin: 0 2px 10px;
  overflow-x: auto;
  overflow-y: hidden;
  white-space: nowrap;
}
.rail-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 100%;
  width: max-content;
}
/* The trailing fade while the chips exceed the row (the mock's `.rail.overflowing`); hidden past the edge, reachable by scrolling. */
.rail.is-overflowing {
  mask-image: linear-gradient(90deg, #000 0 calc(100% - 26px), transparent);
}
/* A reference chip: a quiet fill pill of rail height, the `PageRef` language inside it (the chip keeps its own words and figures,
   its own muted ink, and its own name). Not a button: no ring, no press, no ×. */
.ref-pill {
  display: inline-flex;
  flex: none;
  align-items: center;
  height: 34px;
  padding: 0 9px;
  border-radius: var(--radius-pill);
  background-color: var(--color-fill);
}
/* The tool chips are the base's (`UiComposerChip`); the active Spoiler one is marked in ink (pressed state, `aria-pressed` said too). */
.rail-row :deep(.chip.is-on) {
  background-color: var(--color-ink);
  box-shadow: none;
  color: var(--color-on-ink);
}
/* Comings and goings (docs/MOTION.md, rule 1: arrive slow, leave fast — `standard` in, the shorter `exit` out) — and, the owner's
   emphasis, a real FLIP move for every sibling a chip shifts: the tools slide along with the references, nothing snaps. */
.rail-chip-enter-active {
  transition:
    opacity var(--duration-standard) var(--ease-standard),
    transform var(--duration-standard) var(--ease-standard);
}
.rail-chip-leave-active {
  /* Out of the row at once, so the siblings move while it fades (the row's width closes over the leaving chip, and the move class
     slides them; the chip itself fades where it stood). */
  position: absolute;
  transition:
    opacity var(--duration-exit) var(--ease-exit),
    transform var(--duration-exit) var(--ease-exit);
}
.rail-chip-enter-from,
.rail-chip-leave-to {
  opacity: 0;
  transform: translateY(2px) scale(0.96);
}
.rail-chip-move {
  transition: transform var(--duration-standard) var(--ease-standard);
}
/* The row is the leaving chip's anchor (`position: absolute` above). */
.rail-row {
  position: relative;
}
/* Reduce Motion: `main.css` cuts every transition to 1 ms (rule 4, every state still arrives); nothing here needs its own rule. */
</style>
