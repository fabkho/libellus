import type { PageRef } from '~/utils/pageRefs'

/**
 * The composer rail's page-reference chips keep one identity while the draft is edited (docs/plans/composer-rail.md): completing
 * `S. 1` to `S. 120` is **one chip growing its words**, never a chip leaving and another arriving per keystroke — the rail's
 * `TransitionGroup` animates only real comings and goings, and a chip that kept its identity only moves (FLIP) when a sibling
 * enters or leaves. Identity is content continuity here, not position: a reference typed before an existing one pushes it along
 * and it keeps its id (it slides, it does not remount), because ids are matched on what was typed and never on the chip's place.
 *
 * The matching is two passes over the new references, both one-to-one and in order:
 * 1. the same `raw` (the exact text of a reference that did not change, duplicates included — each pairs with its own predecessor);
 * 2. one `raw` a prefix of the other (a reference being completed or erased at its end: `S. 1` ↔ `S. 12` ↔ `S. 120`).
 * Whatever is left is new (`allocate()` gives it an id) and whatever was not claimed is gone. A reference edited at its start
 * (`S. 120` becoming `S. 5 120`) is honestly two different references and may remount: no rule may keep a chip whose words
 * changed beyond a completion, or a wrong chip would travel through the text.
 *
 * Pure and framework-free: chips in, chips out (`tests/page-ref-chips.test.ts`).
 */

/** A chip as the rail keeps it: an id that survives the typing, and the reference it draws this moment. */
export type RefChip = { id: string; ref: PageRef }

/**
 * The chips of the next draft: every reference, in its order, each with the id of the chip it continues (`previous`) or a fresh
 * one from `allocate`. The returned ids are unique among themselves and `previous` is never mutated.
 */
export function refChips(previous: readonly RefChip[], refs: readonly PageRef[], allocate: () => string): RefChip[] {
  const claimed = new Set<number>()
  const byRef = new Map<number, string>()
  // Pass 1: a reference that did not change at all, paired in order (`S. 1 S. 1` keeps two chips, each its own).
  refs.forEach((ref, index) => {
    const found = previous.findIndex((chip, at) => !claimed.has(at) && chip.ref.raw === ref.raw)
    if (found >= 0) {
      claimed.add(found)
      const chip = previous[found]
      if (chip) byRef.set(index, chip.id)
    }
  })
  // Pass 2: one being completed or erased at its end — one raw is the other's prefix (and they are not the same text, which
  // pass 1 already settled).
  refs.forEach((ref, index) => {
    if (byRef.has(index)) return
    const found = previous.findIndex(
      (chip, at) => !claimed.has(at) && chip.ref.raw.length > 0 && ref.raw.length > 0 && (chip.ref.raw.startsWith(ref.raw) || ref.raw.startsWith(chip.ref.raw)),
    )
    if (found >= 0) {
      claimed.add(found)
      const chip = previous[found]
      if (chip) byRef.set(index, chip.id)
    }
  })
  return refs.map((ref, index) => ({ id: byRef.get(index) ?? allocate(), ref }))
}
