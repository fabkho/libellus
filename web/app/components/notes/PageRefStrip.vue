<script setup lang="ts">
// The preview strip (docs/plans/page-refs.md, slice 2): the page or line references a draft holds, drawn as chips above the composer's
// capsule **while she types** — `S. 120: the sentence` shows `S. 120` as a chip the moment the number is there, and the chip grows its
// words as she finishes them. The parser (utils/pageRefs.ts) is only read: the field's value is never touched, nothing is parsed into it
// and nothing inside it moves — the strip is a line of the composer above the capsule, not an overlay on the field. That is on purpose:
// the owner's research settled on a strip rather than a chip inside the field, because the chip's own styling moves glyphs and `@fabkho/ui`
// `Composer.vue` is a `<textarea>` and stays one (a quiet hairline under the reference inside the field is a later slice).
//
// **The chips are the thread's chips.** Each one is `components/notes/PageRef.vue`, exactly as `pages/notes/[book]/[chapter].vue` draws
// one in a bubble: no ring (never `confirmed`), no tap, no second styling — and the same localised accessible name for free ("page 120",
// "pages 120 to 125", "page 120, line 21"). The chips show the member's own words (`raw`); only the announcement below is i18n's.
//
// **Scope: the new-note composer only.** The edit bar (`editing`) is left out on purpose: it is a compact capsule rewriting one existing
// note, not the composer she writes a new note in.
//
// **Motion** (docs/MOTION.md): the row's height animates too. It is a `Reveal`'s room — `UiReveal` opens it over `standard` when the
// first reference is recognised and closes it over `exit` when the last is gone — and while at least one reference is in the draft the
// row stands at the height its chips need and only the chips themselves fade (`<TransitionGroup>`, as Home's Tally draws its marks):
// enter over `standard`, leave over `exit`, both the motion tokens' own durations and curves. Nothing moves mid-word (a reference being
// completed is one chip growing its words) and the capsule never moves at all — the dock is bottom-anchored, so the room opens upward
// into the thread. Reduce Motion (rule 4): `main.css` cuts every transition to 1 ms, so the chips and the room arrive at once and the
// state still changes; the room's own short fade is the base's (`Reveal.vue`).
//
// **The announcement, for a screen reader** (`role="status"`, `aria-live="polite"`): the recognised references **in words**, the same
// names a chip's `aria-label` carries. Two rules, both load-bearing (utils/pageRefAnnounce.ts holds the first one and is tested without a
// browser): it speaks only when the **set** of references changes — never per keystroke, never for the same set reordered or re-spelled —
// and it is debounced about half a second, so typing `S. 120` says it once and not for `S.`, `S. 1`, `S. 12`, `S. 120`. The status line
// is the one thing that stays in the page while no reference is recognised: the disappearance of the last chip has to be said somewhere
// ("Nothing recognised"); the strip draws nothing at all then.
import { findPageRefs, type PageRef } from '~/utils/pageRefs'
import { pageRefNames, pageRefSetChanged } from '~/utils/pageRefAnnounce'

const props = defineProps<{
  /** What she is typing (`UiComposer`'s model), read and never written. */
  draft: string
}>()

/** The chips: every reference the draft holds at this moment, in its order. One chip per reference found, duplicates included. */
const refs = computed(() => findPageRefs(props.draft))

const { t } = useI18n()

/** How long the announcement waits for the typing to settle (about half a second): one breath for one reference. */
const ANNOUNCE_MS = 500

/** The set last said, and what was said of it. `pageRefSetChanged` keeps the two the only reason to speak again. */
const said = ref<PageRef[]>([])
const announcement = ref('')
let timer: ReturnType<typeof setTimeout> | undefined

watch(
  () => props.draft,
  () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      const now = findPageRefs(props.draft)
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
</script>

<template>
  <!-- The always-there status line (the base's own pattern, `Composer.vue`'s voice announcement): what the strip recognised, in words.
       It is not the chips that speak — they change per keystroke, and a screen reader must not. -->
  <div>
    <p class="sr-only" role="status" aria-live="polite" data-testid="notesThread.pageRefStrip.status">{{ announcement }}</p>
    <!-- Nothing at all while the draft holds no reference: no room, no height, nothing of the strip is in the page but the line above. -->
    <UiReveal :show="refs.length > 0" data-testid="notesThread.pageRefStrip">
      <!-- Chips keyed by their place in the draft, never by their words: a reference being completed (`S. 1` → `S. 120`) is one chip
           growing its words, and keying by words would make every digit a chip leaving and another arriving. -->
      <TransitionGroup tag="div" name="draft-ref" class="flex flex-wrap items-baseline gap-xs px-md pb-xs">
        <NotesPageRef v-for="(ref, index) in refs" :key="index" :page-ref="ref" data-testid="notesThread.pageRefStrip.chip" />
      </TransitionGroup>
    </UiReveal>
  </div>
</template>

<style scoped>
/* The chips' own comings and goings (docs/MOTION.md, rule 1: arrive slow, leave fast — `standard` in, the shorter `exit` out). The row's
   height is the room's own business (`UiReveal`, above), so these are opacity alone: a chip is a mark appearing, not a thing travelling. */
.draft-ref-enter-active {
  transition: opacity var(--duration-standard) var(--ease-standard);
}
.draft-ref-leave-active {
  transition: opacity var(--duration-exit) var(--ease-exit);
}
.draft-ref-enter-from,
.draft-ref-leave-to {
  opacity: 0;
}
/* Reduce Motion: `main.css` cuts every transition to 1 ms (rule 4, the state still arrives); nothing here needs its own rule. */
</style>
