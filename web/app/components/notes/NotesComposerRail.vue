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
// **The tool chips** use the base's `UiComposerChip`: a picture glyph, GIF and Spoiler. The GIF chip points back down at the
// capsule while its palette is open. Spoiler is a toggle over the per-draft flag the page sends with the next note. A future
// *Scan page* chip joins this same rail through the `tools` slot without a new row.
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

const props = defineProps<{ gifOpen: boolean }>()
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

// WebKit does not focus a tapped button. Give the modal a trigger to restore even there.
function showGifs(event: MouseEvent) {
  ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
  emit('gif')
}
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
watch([chips, () => props.gifOpen], measure, { flush: 'post' })
</script>

<template>
  <div class="rail-frame">
    <!-- What the rail recognised, in words: always in the page, polite, and the only voice of the strip (the chips change per keystroke). -->
    <p
      class="sr-only"
      role="status"
      aria-live="polite"
      data-testid="notesThread.rail.status"
    >
      {{ announcement }}
    </p>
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
      <TransitionGroup
        tag="div"
        name="rail-chip"
        class="rail-row"
        :appear="false"
      >
        <span
          v-for="chip in chips"
          :key="chip.id"
          class="ref-pill"
        >
          <!-- The thread's own chip, unchanged inside the pill: its words, and its localised name ("page 120", "pages 120 to 125"). -->
          <NotesPageRef
            :page-ref="chip.ref"
            :data-chip-id="chip.id"
            data-testid="notesThread.rail.ref"
          />
        </span>
        <UiComposerChip
          key="tool-photo"
          class="tool photo"
          :label="t('notes.rail.photoLabel')"
          data-testid="notesThread.rail.photo"
          @click="emit('photo')"
        >
          <template #icon>
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect
                x="3"
                y="3"
                width="18"
                height="18"
                rx="3"
              />
              <circle
                cx="9"
                cy="9"
                r="2"
              />
              <path d="m4 20 9-9a2 2 0 0 1 3 0l5 5" />
            </svg>
          </template>
        </UiComposerChip>
        <UiComposerChip
          key="tool-gif"
          class="tool"
          :label="t('notes.rail.gifLabel')"
          aria-haspopup="dialog"
          :aria-expanded="gifOpen"
          data-testid="notesThread.rail.gif"
          @click="showGifs"
        >
          <span class="gif inline-flex items-center gap-xs font-mono">{{ t('notes.rail.gif') }}<UiIcon
            v-if="gifOpen"
            name="down"
            :size="14"
          /></span>
        </UiComposerChip>
        <UiComposerChip
          key="tool-spoiler"
          class="tool"
          icon="eyeOff"
          :label="t('notes.rail.spoilerLabel')"
          :aria-pressed="spoiler"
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
.rail-frame {
  height: calc(var(--size-touch) - var(--spacing-bar));
  margin: 0 var(--spacing-xxs) var(--spacing-bar);
}
/* The scrollport must not clip the base chip's extended hit area. */
.rail {
  position: relative;
  top: calc(var(--spacing-bar) / -2);
  display: flex;
  align-items: center;
  height: var(--size-touch);
  overflow-x: auto;
  overflow-y: hidden;
  white-space: nowrap;
}
.rail-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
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
.rail-row .tool {
  min-width: var(--size-touch);
  justify-content: center;
  background-color: var(--color-fill);
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline);
  font-weight: var(--font-weight-medium);
  transition: background-color var(--duration-quick) var(--ease-standard), transform var(--duration-instant) var(--ease-standard);
}
.rail-row .photo {
  gap: 0;
}
.gif {
  vertical-align: middle;
  letter-spacing: 0.04em;
}
.rail-row .tool[aria-expanded='true'],
.rail-row .tool[aria-pressed='true'] {
  color: var(--color-accent-ink);
  background-color: var(--color-accent-soft);
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-accent);
}
.rail-row .tool[aria-expanded='true'] {
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent) 46%, transparent);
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
.rail-row .rail-chip-move {
  transition: transform var(--duration-standard) var(--ease-standard);
}
/* The row is the leaving chip's anchor (`position: absolute` above). */
.rail-row {
  position: relative;
}
/* Reduce Motion: `main.css` cuts every transition to 1 ms (rule 4, every state still arrives); nothing here needs its own rule. */
</style>
