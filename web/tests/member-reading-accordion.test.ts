import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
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
} from '../app/utils/memberReadingAccordion'

/**
 * F2: the immutable Accordion preview on a member's profile (docs/plans/friends-social-progress-follows.md §3.1).
 * The selection/gesture rules are pure and tested directly; the component's source contract pins what it may
 * and may not contain (no reading store, no writes/actions, links through FriendsMemberBookLink, keyboard and
 * reduced-motion paths, testids, shared presentational primitives).
 */
const app = fileURLToPath(new URL('../app/', import.meta.url))
const read = (path: string) => readFileSync(`${app}${path}`, 'utf8')
const COMPONENT = 'components/friends/MemberReadingAccordion.vue'
const source = read(COMPONENT)
/** Lines without comments, for assertions about code and not the header's prose. */
const code = source
  .split('\n')
  .filter((line) => !/^\s*(\/\/|\/\*|\*|<!--)/.test(line))
  .join('\n')

describe('the Accordion preview selection rules', () => {
  it('clamps a book index into the row, with an empty row at 0', () => {
    expect(memberAccordionClamp(-1, 3)).toBe(0)
    expect(memberAccordionClamp(2, 3)).toBe(2)
    expect(memberAccordionClamp(9, 3)).toBe(2)
    expect(memberAccordionClamp(4, 0)).toBe(0)
    expect(memberAccordionClamp(4, 1)).toBe(0)
  })

  it('keeps three books in the window, centring the open one with a spine on each side', () => {
    expect(memberAccordionShift(0, 3)).toBe(0)
    expect(memberAccordionShift(1, 3)).toBe(0)
    expect(memberAccordionShift(2, 3)).toBe(0)
    expect(memberAccordionShift(0, 4)).toBe(0)
    expect(memberAccordionShift(1, 4)).toBe(0)
    expect(memberAccordionShift(2, 4)).toBe(1)
    expect(memberAccordionShift(3, 4)).toBe(1)
    expect(memberAccordionShift(2, 6)).toBe(1)
    expect(memberAccordionShift(5, 6)).toBe(3)
    expect(memberAccordionShift(0, 0)).toBe(0)
  })

  it('adds Home\'s picker only past three books', () => {
    expect(memberAccordionHasPicker(0)).toBe(false)
    expect(memberAccordionHasPicker(3)).toBe(false)
    expect(memberAccordionHasPicker(4)).toBe(true)
    expect(memberAccordionHasPicker(6)).toBe(true)
  })

  it('maps the arrow, Home and End keys and ignores every other key', () => {
    expect(memberAccordionKeyTarget('ArrowRight', 0, 3)).toBe(1)
    expect(memberAccordionKeyTarget('ArrowLeft', 2, 3)).toBe(1)
    expect(memberAccordionKeyTarget('ArrowLeft', 0, 3)).toBe(0)
    expect(memberAccordionKeyTarget('ArrowRight', 2, 3)).toBe(2)
    expect(memberAccordionKeyTarget('Home', 2, 3)).toBe(0)
    expect(memberAccordionKeyTarget('End', 0, 3)).toBe(2)
    expect(memberAccordionKeyTarget('Enter', 1, 3)).toBeNull()
    expect(memberAccordionKeyTarget('ArrowRight', 0, 0)).toBeNull()
  })

  it('steps one book at a time and stops at both ends', () => {
    expect(memberAccordionNext(0, 1, 3)).toBe(1)
    expect(memberAccordionNext(2, 1, 3)).toBe(2)
    expect(memberAccordionNext(1, -1, 3)).toBe(0)
    expect(memberAccordionNext(0, -1, 3)).toBe(0)
    expect(memberAccordionNext(1, 0, 3)).toBe(1)
  })

  it('turns a horizontal drag into a clamped -1..1 pull, with no width as 0', () => {
    expect(memberAccordionDragOffset(-62, 100)).toBe(1)
    expect(memberAccordionDragOffset(62, 100)).toBe(-1)
    expect(memberAccordionDragOffset(-500, 100)).toBe(1)
    expect(memberAccordionDragOffset(500, 100)).toBe(-1)
    expect(memberAccordionDragOffset(-20, 100)).toBeCloseTo(0.3226, 3)
    expect(memberAccordionDragOffset(-20, 0)).toBe(0)
  })

  it('steps on a quick flick or a pull past a third, never on a small slow drag', () => {
    expect(memberAccordionSwipeDirection(0.1, 0.5, 80)).toBe(1)
    expect(memberAccordionSwipeDirection(-0.1, -0.5, 80)).toBe(-1)
    expect(memberAccordionSwipeDirection(0.4, 0, 200)).toBe(1)
    expect(memberAccordionSwipeDirection(-0.4, 0, 200)).toBe(-1)
    expect(memberAccordionSwipeDirection(0.2, 0, 200)).toBe(0)
    expect(memberAccordionSwipeDirection(0, 0.5, 120)).toBe(0)
  })

  it('locks the drag axis past the 7 px slop: horizontal pans, vertical leaves the scroll', () => {
    expect(memberAccordionDragAxis(3, 2)).toBeNull()
    expect(memberAccordionDragAxis(-6, 1)).toBeNull()
    expect(memberAccordionDragAxis(-7, 1)).toBe('x')
    expect(memberAccordionDragAxis(4, 8)).toBe('y')
    expect(memberAccordionDragAxis(8, 8)).toBe('y')
    expect(memberAccordionDragAxis(-20, 4)).toBe('x')
  })

  it('keeps the drag alive while a child\'s implicit capture moves to the stage', () => {
    expect(memberAccordionOwnsCapture('lostpointercapture', false)).toBe(false)
    expect(memberAccordionOwnsCapture('lostpointercapture', true)).toBe(true)
    expect(memberAccordionOwnsCapture('pointerup', false)).toBe(true)
    expect(memberAccordionOwnsCapture('pointercancel', false)).toBe(true)
  })

  it('opens one settled book at a time', () => {
    expect(memberAccordionWeights(1, 3)).toEqual([0, 1, 0])
    expect(memberAccordionWeights(2, 4)).toEqual([0, 0, 1, 0])
    expect(memberAccordionWeights(0, 0)).toEqual([])
    expect(memberAccordionWeights(1, 3).reduce((sum, open) => sum + open, 0)).toBe(1)
  })
})

describe('the immutable Accordion preview component', () => {
  it('uses no reading store, no reading days, no writes and no action controls', () => {
    expect(code).not.toMatch(/useReadingStore|useReadingDays|stores\/reading|readingLayout|useReadingLayout/)
    expect(code).not.toMatch(/openProgress|openFinish|undoProgress|progressUndo|update_progress|set_progress/)
    expect(code).not.toMatch(/book\.progress\.(update|updateShort|undo|saved)|book\.finish/)
    expect(code).not.toMatch(/<UiButton\b|<UiIcon\b|card-action|card-menu|data-testid="[^"]*\.(update|finish|undo|more)/)
    expect(code).not.toMatch(/defineEmits|emit\(/)
  })

  it('links cover and title through FriendsMemberBookLink, never Books itself', () => {
    expect((code.match(/<FriendsMemberBookLink/g) ?? []).length).toBe(2)
    expect(code).toContain(':book="book.entry.book"')
    expect(code).not.toMatch(/<NuxtLink\b|<a\b|useBookStore|useBookStore\(\)/)
    // The cover repeats the title's link for the eye only; the title link is the one keyboard and screen readers use.
    expect(code).toMatch(/<FriendsMemberBookLink[\s\S]*?tabindex="-1"[\s\S]*?aria-hidden="true"/)
  })

  it('draws on the shared presentational pieces and the F1 progress mapper', () => {
    expect(code).toContain('<UiBookCover')
    expect(code).toContain('<UiAmbient')
    expect(code).toContain('<UiProgress')
    expect(code).toContain('useProgressText()')
    expect(code).toContain('memberProgressOf(entry.progress)')
    expect(code).toContain('useCoverHosts()')
    expect(code).toContain('coverImage(')
    expect(code).toContain('shownBook(')
  })

  it('uses Home\'s progress fallbacks: The end., percent-only, page without count, Not started yet, Started', () => {
    expect(code).toContain("t('book.progress.theEnd')")
    expect(code).toContain("t('member.notStarted')")
    expect(code).toContain("t('member.startedOn'")
    expect(code).toContain("t('book.progress.label')")
    expect(code).toContain('member.readingAccordion.theEnd')
    expect(code).toContain('member.readingAccordion.progressValue')
    expect(code).toContain('member.readingAccordion.progressTotal')
    expect(code).toContain('member.readingAccordion.progressPercent')
    expect(source).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('supports tap, swipe, keyboard arrows, picker and reduce motion', () => {
    expect(code).toContain('@keydown="keydown"')
    expect(code).toContain('memberAccordionKeyTarget(')
    expect(code).toContain("role=\"tablist\"")
    expect(code).toContain(':aria-selected="active === book.index"')
    expect(code).toContain('@pointerdown.capture="down"')
    expect(code).toContain('@pointermove="move"')
    expect(code).toContain('@pointerup="up"')
    expect(code).toContain('@click="choose(book.index)"')
    expect(code).toContain('role="status"')
    expect(code).toContain('prefersReducedMotion()')
    expect(code).toContain('memberAccordionHasPicker(')
    expect(code).toContain('memberAccordionSwipeDirection(')
    expect(code).toContain('memberAccordionDragOffset(')
    expect(code).toContain('memberAccordionDragAxis(')
    expect(code).toContain('memberAccordionOwnsCapture(')
    // A child's implicit touch capture moving to the stage must not be mistaken for the gesture's end.
    expect(code).toContain("event.type, event.target === event.currentTarget")
    // A mouse press on a cover/title link waits for the click so it can still become a drag, as on Home.
    expect(code).toContain("event.pointerType === 'mouse'")
    expect(code).toContain("event.target.closest('a')")
  })

  it('renders one open jacket plus up to two spines, with the 320 px row kept intact', () => {
    expect(code).toContain('--full: calc(100cqw - var(--neighbours) * var(--step))')
    expect(code).toContain('--spine: calc(var(--step) - var(--spacing-grabber))')
    expect(code).toContain('--extra: calc(var(--full) - var(--spine))')
    expect(code).toContain('@container (max-width: 20.625rem)')
    // No single-card collapse at 320 and no Gallery/Depth layout switch: always the Accordion row.
    expect(source).not.toContain(':has(.select-book)')
    expect(code).not.toMatch(/data-layout|layout === 'depth'|ReadingGallery|regal|three/i)
  })

  it('names every test target under member.readingAccordion', () => {
    for (const id of [
      "data-testid=\"member.readingAccordion\"",
      "'member.readingAccordion.open'",
      "data-testid=\"member.readingAccordion.spine\"",
      "'member.readingAccordion.progressValue'",
      "'member.readingAccordion.progressTotal'",
      "'member.readingAccordion.progressPercent'",
      "'member.readingAccordion.theEnd'",
      "data-testid=\"member.readingAccordion.picker\"",
      "data-testid=\"member.readingAccordion.pick\"",
    ]) expect(source).toContain(id)
  })
})
