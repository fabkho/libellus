import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { collectionEntryDelay, entryDelay } from '../app/composables/useEntryListMotion'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * The Library's collection-grade list motion and its quiet view action in the sticky tabs row
 * (docs/MOTION.md, Collection rows; docs/parity.md, Library and Library filters and sort): the pure
 * stagger helper plus source contracts for the shared composable/CSS, the list markup, the toolbar,
 * chip motion and the copy keys.
 */

describe('Library list entrance stagger', () => {
  it('shares the Collection helper: two fifths of `instant`, capped after seven steps', () => {
    expect(entryDelay).toBe(collectionEntryDelay)
    expect(entryDelay(0, 100)).toBe(0)
    expect(entryDelay(1, 100)).toBe(40)
    expect(entryDelay(7, 100)).toBe(280)
    expect(entryDelay(30, 100)).toBe(280)
  })
})

describe('Library list motion contract', () => {
  const library = read('../app/pages/library.vue')
  const motion = read('../app/composables/useEntryListMotion.ts')
  const css = read('../app/assets/css/entry-motion.css')
  const mainCss = read('../app/assets/css/main.css')
  const entryRow = read('../app/components/library/EntryRow.vue')
  const card = read('../app/components/reading/Card.vue')

  it('reuses the shared composable in all three Library lists with real list/surface layers', () => {
    expect(motion).toContain("':scope > li > .track > .surface'")
    expect(motion).toContain('data-entry-intro')
    expect(motion).toContain("'data-entry-motion'")
    expect(motion).toContain('watch(order, finish)')
    expect(motion).toContain("addEventListener('pointerdown'")
    expect(motion).toContain("addEventListener('focusin'")
    expect(motion).toContain("addEventListener('visibilitychange'")
    expect(motion).toContain('prefersReducedMotion()')
    expect(library).toContain("from '~/composables/useEntryListMotion'")
    expect(library).toContain('useEntryListMotion(wantMotionEl, wantOrder, { quietMount: true })')
    expect(library).toContain("surfaces: 'ul > li > .track > .surface'")
    expect((library.match(/quietMount: true/g) ?? []).length).toBe(3)
    expect((library.match(/tag="ul"\n\s+still/g) ?? []).length).toBe(3)
    expect((library.match(/tag="ul"/g) ?? []).length).toBe(3)
    expect((library.match(/class="track"/g) ?? []).length).toBe(3)
    expect(library).toContain('data-testid="library.wantToRead"')
    expect(library).toContain('data-testid="library.reading"')
    expect(library).toContain('data-testid="library.finished"')
    expect(library).toContain('ref="finishedMotion"')
    expect(library).toContain('class="surface entry-surface"')
    expect(library).toContain('class="surface entry-surface entry-surface--fill rounded-md"')
  })

  it('enters, leaves and presses through the shared CSS, with Collection and Reduce Motion intact', () => {
    expect(mainCss).toContain("@import './entry-motion.css';")
    expect(css).toContain("@keyframes entry-in")
    expect(css).toContain("@keyframes entry-out")
    expect(css).toContain("[data-entry-motion='enter'] > .track > .surface")
    expect(css).toContain("[data-entry-motion='leave'] > .track > .surface")
    expect(css).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(css).toContain('.entry-row:not(.lifted, .making-room, .still) .entry-surface')
    expect(css).toContain(':has(.entry-book:active)')
    expect(css).toContain('background-color: var(--color-fill-strong)')
    expect(entryRow).toContain('entry-book')
    expect(entryRow).not.toContain('.row::after')
    expect(card).toContain('entry-book')
  })

  it('keeps the one quiet view button in the sticky tabs row, separate from the tabs', () => {
    expect(library).toContain('role="tablist"')
    expect(library).toContain('data-testid="library.toolbar"')
    expect(library).toContain('data-testid="library.view"')
    expect(library).not.toContain('data-testid="library.view.filter"')
    expect(library).not.toContain('data-testid="library.view.sort"')
    expect(library).toContain(':aria-label="filterLabel"')
    expect(library).toContain(':aria-pressed="chips.length > 0 || sortChanged"')
    expect(library).toContain('data-testid="library.view.filterCount"')
    expect(library).toContain('<svg')
    expect(library).toContain('stroke-width="2"')
    expect(library).toContain('aria-hidden="true"')
    // The view button is a sibling after the tablist, never a button inside role=tablist.
    const tablist = library.indexOf('role="tablist"')
    const view = library.indexOf('data-testid="library.view"')
    expect(view).toBeGreaterThan(tablist)
    expect(library.slice(tablist, view)).toContain('</div>')
    expect(library).toContain('v-model:filter-open="filterOpen"')
    expect(library).not.toContain('sortOpen')
  })

  it('animates the chips row outside the sticky toolbar, with no border and no result count', () => {
    const viewBar = read('../app/components/library/ViewBar.vue')
    expect(library).not.toContain('library.view.count')
    expect(viewBar).not.toContain('library.view.count')
    expect(viewBar).not.toContain('library.view.countOf')
    expect(viewBar).not.toContain('LibrarySortSheet')
    expect(viewBar).toContain('<UiListMotion')
    expect(viewBar).toContain('class="view-chips-motion"')
    expect(viewBar).toContain('data-testid="library.view.chips"')
    expect(viewBar).toContain('<TransitionGroup')
    expect(viewBar).toContain('name="chip"')
    expect(viewBar).toContain('data-testid="library.view.chip"')
    expect(viewBar).toContain('data-testid="library.view.clear"')
    expect(viewBar).toContain('<LibraryFilterSheet')
    expect(viewBar).not.toContain('border-b')
    expect(viewBar).not.toContain('border-hairline')
    // The chips row sits outside the sticky toolbar (in the page's panel, under the tabs).
    expect(library.indexOf('<LibraryViewBar')).toBeGreaterThan(library.indexOf('data-testid="library.toolbar"'))
    expect(library.indexOf('data-testid="library.view.chips"')).toBe(-1)
    const en = JSON.parse(read('../i18n/locales/en.json')) as { library: { view: Record<string, unknown> } }
    const de = JSON.parse(read('../i18n/locales/de.json')) as { library: { view: Record<string, unknown> } }
    for (const messages of [en, de]) {
      expect(messages.library.view.count).toBeUndefined()
      expect(messages.library.view.countOf).toBeUndefined()
      expect(messages.library.view.filterCount).toBeTruthy()
      expect(messages.library.view.filter).toBe('Filter')
      expect(messages.library.view.label).toBeTruthy()
      expect(messages.library.view.sort).toBeTruthy()
    }
  })

  it('keeps the swipe surface and its gesture utilities', () => {
    expect(library).toContain('data-testid="library.swipeSurface"')
    expect(library).toContain('touch-action: pan-y pinch-zoom')
    expect(library).toContain("from '~/utils/librarySwipe'")
    expect(library).toContain('@lostpointercapture="onSwipeCancel"')
    expect(library).toContain('@click.capture="swallowSwipe"')
  })
})
