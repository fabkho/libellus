import { describe, expect, it } from 'vitest'
import { findPageRefs } from '@/utils/pageRefs'
import { refChips, type RefChip } from '@/utils/pageRefChips'

/**
 * The composer rail's chips keep one identity while the draft is typed (docs/plans/composer-rail.md): a reference being completed grows
 * its words inside one chip (no per-keystroke remount, or the rail would flicker), a reference typed before an existing one enters at the
 * head and the old chip keeps its id (it slides, `TransitionGroup`'s FLIP), and a reference edited out leaves. Identity is content
 * continuity, never the chip's place in the row.
 */

/** The chips of one draft: `refChips` over what the parser reads, with a serial for fresh ids. */
function chipsOf(previous: RefChip[], draft: string, serial: { n: number }): RefChip[] {
  return refChips(previous, findPageRefs(draft), () => `ref:${++serial.n}`)
}

const ids = (chips: RefChip[]): string[] => chips.map((c) => c.id)

describe('a page-reference chip keeps its identity while she types', () => {
  it('completing a reference is one chip growing its words, keystroke by keystroke', () => {
    const serial = { n: 0 }
    let chips = chipsOf([], 'S. 1', serial)
    expect(ids(chips)).toEqual(['ref:1'])
    for (const draft of ['S. 12', 'S. 120']) {
      const next = chipsOf(chips, draft, serial)
      // The same id, still one chip: no leaving and arriving per digit.
      expect(ids(next)).toEqual(['ref:1'])
      chips = next
    }
    expect(chips[0]!.ref.raw).toBe('S. 120')
  })

  it('erasing the digits back keeps the same chip too', () => {
    const serial = { n: 0 }
    const chips = chipsOf([], 'S. 120', serial)
    expect(ids(chipsOf(chips, 'S. 12', serial))).toEqual(['ref:1'])
  })

  it('a reference typed before an existing one enters at the head and the old chip keeps its id', () => {
    const serial = { n: 0 }
    const chips = chipsOf([], 'S. 120', serial)
    const next = chipsOf(chips, 'S. 5 and S. 120', serial)
    expect(ids(next)).toEqual(['ref:2', 'ref:1'])
    expect(next.map((c) => c.ref.raw)).toEqual(['S. 5', 'S. 120'])
  })

  it('a reference edited out leaves: its id is gone and no other chip takes it', () => {
    const serial = { n: 0 }
    const chips = chipsOf([], 'S. 1 and S. 2', serial)
    expect(ids(chips)).toEqual(['ref:1', 'ref:2'])
    const next = chipsOf(chips, 'S. 2', serial)
    expect(ids(next)).toEqual(['ref:2'])
  })

  it('duplicates stay two chips, each paired with its own predecessor in order', () => {
    const serial = { n: 0 }
    const chips = chipsOf([], 'S. 7 S. 7', serial)
    expect(ids(chips)).toEqual(['ref:1', 'ref:2'])
    expect(ids(chipsOf(chips, 'S. 7 S. 7', serial))).toEqual(['ref:1', 'ref:2'])
  })

  it('a reference changed beyond a completion is honestly a new chip', () => {
    const serial = { n: 0 }
    const chips = chipsOf([], 'S. 120', serial)
    const next = chipsOf(chips, 'S. 200', serial)
    expect(ids(next)).toEqual(['ref:2'])
  })

  it('ids are unique among the chips it answers with', () => {
    const serial = { n: 0 }
    const chips = chipsOf([], 'S. 1 S. 1 S. 2', serial)
    expect(new Set(ids(chips)).size).toBe(chips.length)
    const next = chipsOf(chips, 'S. 1 S. 1 S. 2 S. 3', serial)
    expect(new Set(ids(next)).size).toBe(next.length)
    expect(ids(next).slice(0, 3)).toEqual(ids(chips))
  })
})
