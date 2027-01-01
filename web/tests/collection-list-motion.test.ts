import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { collectionEntryDelay } from '../app/composables/useCollectionListMotion'

/**
 * The quiet motion of a Collection's rows (docs/MOTION.md, "Collection rows"): the pure stagger
 * helper and the source contracts for its layers, the shared list motion and Reduce Motion.
 */

describe('Collection row entrance stagger', () => {
  it('starts at once, steps two fifths of `instant` per row, and caps after seven steps', () => {
    expect(collectionEntryDelay(-1, 100)).toBe(0)
    expect(collectionEntryDelay(0, 100)).toBe(0)
    expect(collectionEntryDelay(1, 100)).toBe(40)
    expect(collectionEntryDelay(3, 100)).toBe(120)
    expect(collectionEntryDelay(7, 100)).toBe(280)
    expect(collectionEntryDelay(8, 100)).toBe(280)
    expect(collectionEntryDelay(40, 100)).toBe(280)
    expect(collectionEntryDelay(5, 120)).toBeCloseTo(240)
  })

  it('never decreases and stays within the cap for a long shelf', () => {
    const delays = Array.from({ length: 30 }, (_, index) => collectionEntryDelay(index, 100))
    expect(delays).toEqual([...delays].sort((a, b) => a - b))
    expect(delays.every((delay) => delay >= 0 && delay <= 280)).toBe(true)
    expect(delays.at(-1)).toBe(delays[7])
  })
})

describe('Collection row structures and motion contract', () => {
  const entryList = readFileSync(new URL('../app/components/collections/EntryList.vue', import.meta.url), 'utf8')

  it('keeps the real list, row link, drag handle and live region while using the room motion wrapper', () => {
    expect(entryList).toContain('<UiListMotion')
    expect(entryList).toContain('tag="ol"')
    expect(entryList).toContain('still')
    expect(entryList).toContain('<li')
    expect(entryList).toContain('<BookLink')
    expect(entryList).toContain('data-testid="collection.entryLink"')
    expect(entryList).toContain('data-testid="collection.entry"')
    expect(entryList).toContain('data-testid="collection.grip"')
    expect(entryList).toContain('data-grip')
    expect(entryList).toContain('data-testid="collection.announcement"')
    expect(entryList).toContain('aria-live="polite"')
  })

  it('layers drag on the li, a track for the future swipe and a surface for entrance and press', () => {
    const row = entryList.indexOf('<li')
    const track = entryList.indexOf('class="track"')
    const surface = entryList.indexOf('class="surface')
    expect(row).toBeGreaterThan(-1)
    expect(track).toBeGreaterThan(row)
    expect(surface).toBeGreaterThan(track)
    expect(entryList).toContain('@enter="enterRow"')
    expect(entryList).toContain('@leave="leaveRow"')
    expect(entryList).toContain('@after-leave="clearRow"')
    expect(entryList).toContain('@leave-cancelled="clearRow"')
  })

  it('animates with tokens and skips travel and press scale under Reduce Motion', () => {
    expect(entryList).toContain('var(--duration-standard)')
    expect(entryList).toContain('var(--duration-exit)')
    expect(entryList).toContain('var(--duration-instant)')
    expect(entryList).toContain('var(--ease-standard)')
    expect(entryList).toContain('var(--ease-exit)')
    expect(entryList).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(entryList).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none/)
  })
})
