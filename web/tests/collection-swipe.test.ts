import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_FLICK,
  SWIPE_HYSTERESIS,
  canCommit,
  commitPoint,
  projectVelocity,
  swipeRubberBand,
  settleTarget,
  shouldCommit,
  swipeIntent,
  swipeInverse,
  swipeMap,
  swipeVelocityOf,
} from '../app/utils/swipeRow'

/**
 * The pure physics of the Collection row swipe (`utils/swipeRow.ts`): axis lock, fingerprint,
 * rubber-band resistance, velocity/projected settle, full-swipe commit and the action rail.
 * No DOM: the gesture wiring and accessibility are covered by `e2e/collections-swipe.spec.ts`.
 */

const WIDTH = 390

describe('axis lock and hysteresis', () => {
  it('waits for 10 px of horizontal travel before locking a swipe', () => {
    expect(SWIPE_HYSTERESIS).toBe(10)
    expect(swipeIntent(0, 0)).toBe('pending')
    expect(swipeIntent(9, 0)).toBe('pending')
    expect(swipeIntent(-9, 2)).toBe('pending')
    expect(swipeIntent(10, 0)).toBe('swipe')
    expect(swipeIntent(-10, 0)).toBe('swipe')
  })

  it('locks only when horizontal motion beats vertical motion', () => {
    expect(swipeIntent(24, 12)).toBe('swipe')
    expect(swipeIntent(-24, 12)).toBe('swipe')
    // A vertical drag is scrolling, even when a little sideways drift is present.
    expect(swipeIntent(12, 24)).toBe('scroll')
    expect(swipeIntent(-12, 24)).toBe('scroll')
    expect(swipeIntent(12, 12)).toBe('scroll')
    expect(swipeIntent(0, 12)).toBe('scroll')
    // A small sideways wobble while the page scrolls stays pending (or scroll once vertical passes).
    expect(swipeIntent(4, 6)).toBe('pending')
    expect(swipeIntent(4, 12)).toBe('scroll')
  })
})

describe('following the finger and resistance', () => {
  it('moves 1:1 up to the action width, then resists', () => {
    expect(SWIPE_ACTION_WIDTH).toBe(80)
    expect(swipeMap(0, WIDTH)).toBe(0)
    expect(swipeMap(40, WIDTH)).toBe(40)
    expect(swipeMap(80, WIDTH)).toBe(80)
    // Past the rail, the row moves less than the finger.
    const over = swipeMap(120, WIDTH)
    expect(over).toBeGreaterThan(80)
    expect(over).toBeLessThan(120)
    // Pulling right (negative raw) only rubber-bands back.
    const back = swipeMap(-60, WIDTH)
    expect(back).toBeLessThan(0)
    expect(Math.abs(back)).toBeLessThan(60)
  })

  it('rubber-bands with the dimension and resistance', () => {
    expect(swipeRubberBand(0, 390, 0.55)).toBe(0)
    expect(swipeRubberBand(50, 390, 0.55)).toBeLessThan(50)
    expect(swipeRubberBand(50, 390, 0.55)).toBeGreaterThan(0)
    expect(swipeRubberBand(-50, 390, 0.55)).toBeLessThan(0)
    expect(swipeRubberBand(50, 390, 0.2)).toBeLessThan(swipeRubberBand(50, 390, 0.8))
  })

  it('inverts the mapping so grab mid-animation never jumps', () => {
    for (const exposed of [-12, 0, 40, 80, 120]) {
      expect(swipeMap(swipeInverse(exposed, WIDTH), WIDTH)).toBeCloseTo(exposed, 6)
    }
  })
})

describe('velocity and projected settle', () => {
  it('measures velocity over the samples and ignores a lone sample', () => {
    expect(swipeVelocityOf([])).toBe(0)
    expect(swipeVelocityOf([[0, 0]])).toBe(0)
    expect(swipeVelocityOf([[0, 0], [100, 40]])).toBeCloseTo(400)
    expect(swipeVelocityOf([[0, 0], [50, 20], [100, 60]])).toBeCloseTo(600)
    expect(swipeVelocityOf([[0, 0], [0, 60]])).toBe(0)
  })

  it('projects a constant deceleration', () => {
    expect(projectVelocity(0)).toBe(0)
    expect(projectVelocity(100)).toBeGreaterThan(0)
    expect(projectVelocity(100)).toBeLessThan(projectVelocity(200))
  })

  it('opens or closes by flick or projected position, not only distance', () => {
    expect(SWIPE_FLICK).toBe(110)
    expect(settleTarget({ exposed: 10, velocity: 0 })).toBe(0)
    expect(settleTarget({ exposed: 70, velocity: 0 })).toBe(80)
    // A quick flick opens even from a short distance; a flick back closes even when far open.
    expect(settleTarget({ exposed: 20, velocity: 400 })).toBe(80)
    expect(settleTarget({ exposed: 70, velocity: -400 })).toBe(0)
    // Just below the flick speed uses the projected position around the half-way point.
    expect(settleTarget({ exposed: 35, velocity: 0 })).toBe(0)
    expect(settleTarget({ exposed: 45, velocity: 0 })).toBe(80)
    expect(settleTarget({ exposed: 20, velocity: 50 })).toBe(80)
    expect(settleTarget({ exposed: 60, velocity: -100 })).toBe(0)
  })
})

describe('full-swipe commit', () => {
  it('commits past ~60% of the row width, and never before the rail', () => {
    expect(commitPoint(390)).toBeCloseTo(234)
    expect(commitPoint(320)).toBeCloseTo(192)
    expect(canCommit(320)).toBe(true)
    expect(canCommit(390)).toBe(true)
    expect(shouldCommit(233, 390)).toBe(false)
    expect(shouldCommit(234, 390)).toBe(true)
    expect(shouldCommit(300, 390)).toBe(true)
  })

  it('has no commit on a row too narrow to hold rail and threshold', () => {
    const tiny = 100
    expect(canCommit(tiny)).toBe(false)
    expect(shouldCommit(90, tiny)).toBe(false)
    expect(swipeMap(200, tiny)).toBeLessThan(swipeMap(200, WIDTH))
  })
})

describe('Collection swipe row source contract', () => {
  const entryList = readFileSync(new URL('../app/components/collections/EntryList.vue', import.meta.url), 'utf8')

  it('uses pointer/CSS tokens without adding motion-v or Hugeicons', () => {
    expect(entryList).not.toContain('motion-v')
    expect(entryList).not.toContain('@hugeicons')
    expect(entryList).toContain("from '~/utils/swipeRow'")
    expect(entryList).toContain('touch-action: pan-y')
    expect(entryList).toContain('var(--duration-quick)')
    expect(entryList).toContain('var(--ease-standard)')
    expect(entryList).toContain('prefersReducedMotion()')
  })

  it('keeps the real list layers and adds the rail, toggle and live error', () => {
    const row = entryList.indexOf('<li')
    const track = entryList.indexOf('class="track"')
    const surface = entryList.indexOf('class="surface')
    expect(row).toBeGreaterThan(-1)
    expect(track).toBeGreaterThan(row)
    expect(surface).toBeGreaterThan(track)
    for (const id of ['collection.swipeTrack', 'collection.swipeSurface', 'collection.rail', 'collection.remove', 'collection.removeToggle', 'collection.removeError']) {
      expect(entryList).toContain(`data-testid="${id}"`)
    }
    expect(entryList).toContain(':inert="!isOpen(entry.id) || undefined"')
    expect(entryList).toContain(':aria-hidden="!isOpen(entry.id) ? \'true\' : undefined"')
    expect(entryList).toContain(':aria-expanded="isOpen(entry.id) ? \'true\' : \'false\'"')
    expect(entryList).toContain(':aria-controls="railId(entry.id)"')
    expect(entryList).toContain('aria-keyshortcuts="ArrowLeft"')
    expect(entryList).toContain('role="alert"')
    expect(entryList).toContain('collections.removeEntry(props.collectionId, id)')
  })

  it('uses the danger tokens for the Remove action and disables its transitions under Reduce Motion', () => {
    expect(entryList).toContain('var(--color-error)')
    expect(entryList).toContain('var(--swipe-action-width)')
    expect(entryList).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.rail,[\s\S]*\.track,[\s\S]*\.remove-action[\s\S]*transition: none/)
  })

  it('draws the Vue Bits-style action: a trash icon over the small medium Remove label with hover and press feedback', () => {
    expect(entryList).toContain('name="trash"')
    expect(entryList).toContain(':size="20"')
    expect(entryList).not.toContain('name="minus"')
    expect(entryList).toContain('class="remove-label"')
    expect(entryList.indexOf('name="trash"')).toBeLessThan(entryList.indexOf('class="remove-label"'))
    expect(entryList).toContain('flex-direction: column')
    expect(entryList).toContain('gap: var(--spacing-xs)')
    expect(entryList).toContain('color: var(--color-on-ink)')
    expect(entryList).toContain('font-size: var(--text-meta)')
    expect(entryList).toContain('font-weight: var(--font-weight-medium)')
    expect(entryList).toContain('@media (hover: hover)')
    expect(entryList).toMatch(/\.remove-action::after[\s\S]*background: currentColor;[\s\S]*opacity: 0;/)
    expect(entryList).toMatch(/@media \(hover: hover\)[\s\S]*\.remove-action:not\(:disabled\):hover::after[\s\S]*opacity: 0\.08/)
    expect(entryList).toMatch(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*\.remove-action:not\(:disabled\):active[\s\S]*scale: 0\.97/)
  })
})
