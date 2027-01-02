import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Source contracts for the Library refinement round (docs/parity.md, Library and Library filters and sort;
 * docs/MOTION.md, Library lists): the quiet single view icon in the sticky tabs row, left-spaced tab
 * typography, borderless animated chips, compact Library cards, the friends-style unified Filter & sort
 * sheet and the status-bar veil. Browser geometry lives in web/e2e/libraryToolbarChecks.ts and
 * web/e2e/library-refine.spec.ts.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('Library refined toolbar and tabs', () => {
  const library = read('app/pages/library.vue')

  it('keeps one quiet icon-only view button in the tabs row, with no background or border', () => {
    expect(library).toContain('data-testid="library.view"')
    expect(library).not.toContain('data-testid="library.view.filter"')
    expect(library).not.toContain('data-testid="library.view.sort"')
    expect(library).toContain('<svg')
    expect(library).toContain('M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4')
    expect(library).toMatch(/\.view-button\s*\{[^}]*border: 0;[^}]*background: transparent;/s)
    expect(library).toMatch(/\.view-button\s*\{[^}]*width: var\(--size-touch\);[^}]*height: var\(--size-touch\);/s)
    expect(library).toMatch(/\.view-button\s*\{[^}]*color: var\(--color-ink-faint\);/s)
    expect(library).toMatch(/\.view-button\[aria-pressed='true'\]\s*\{\s*color: var\(--color-ink\);\s*\}/s)
    expect(library).toContain('stroke-width="2"')
    expect(library).toContain('data-testid="library.view.filterCount"')
    expect(library).toContain(':aria-label="filterLabel"')
    expect(library).toContain(':aria-pressed="chips.length > 0 || sortChanged"')
    expect(library).toContain("t('library.view.label')")
    expect(library).not.toContain('UiRoundButton')
  })

  it('left-spaces the tabs with natural gaps and only narrows them at 380/340 px', () => {
    expect(library).toMatch(/\.library-tablist\s*\{[^}]*justify-content: flex-start;[^}]*column-gap: var\(--spacing-lg\);/s)
    expect(library).toMatch(/@media \(max-width: 380px\)\s*\{\s*\.library-tablist\s*\{\s*column-gap: var\(--spacing-md\);/s)
    expect(library).toMatch(/@media \(max-width: 340px\)\s*\{[^@]*\.library-tablist\s*\{\s*column-gap: var\(--spacing-xs\);/s)
    expect(library).toMatch(/@media \(max-width: 340px\)\s*\{[^@]*\.segment\s*\{[^}]*gap: var\(--spacing-xxs\);[^}]*font-size: var\(--text-footnote\);/s)
    expect(library).not.toContain('justify-content: space-between')
    expect(library).toContain("t(`library.segment.${status}`)")
    expect(library).toContain('role="tab"')
    expect(library).toContain(':aria-selected="segment === status"')
    expect(library).toContain('@keydown="onTabsKeydown"')
  })

  it('makes the tabs row sticky and measures its height into the year-heading offset', () => {
    expect(library).toMatch(/\.library-toolbar\s*\{[^}]*position: sticky;[^}]*top: var\(--safe-area-top\);[^}]*z-index: 20;/s)
    expect(library).toContain(':style="{ \'--library-toolbar-h\': `${toolbarH}px` }"')
    expect(library).toContain('new ResizeObserver(measureToolbar)')
    expect(library).toContain('top: calc(var(--safe-area-top) + var(--library-toolbar-h, var(--size-touch)));')
  })

  it('keeps chips outside the sticky block, without a border, animated by the list motion and TransitionGroup', () => {
    const viewBar = read('app/components/library/ViewBar.vue')
    expect(library.indexOf('<LibraryViewBar')).toBeGreaterThan(library.indexOf('data-testid="library.toolbar"'))
    expect(viewBar).toContain('<UiListMotion')
    expect(viewBar).toContain('class="view-chips-motion"')
    expect(viewBar).toContain('data-testid="library.view.chips"')
    expect(viewBar).toContain('<TransitionGroup')
    expect(viewBar).toContain('name="chip"')
    expect(viewBar).toContain('.chip-move')
    expect(viewBar).not.toContain('border-b')
    expect(viewBar).not.toContain('border-hairline')
    expect(existsSync(join(process.cwd(), 'app/components/library/SortSheet.vue'))).toBe(false)
  })
})

describe('Library compact reading card', () => {
  const card = read('app/components/reading/Card.vue')
  const library = read('app/pages/library.vue')

  it('adds compact density only to the Library, keeping Home untouched', () => {
    expect(card).toContain('compact?: boolean')
    expect(card).toContain(":data-density=\"compact ? 'compact' : undefined\"")
    expect(card).toContain("class=\"card-since figures mt-sm text-meta text-ink-faint wrap-anywhere\"")
    expect(library).toMatch(/<ReadingCard[^>]*scope="library"[^>]*cover="md"[^>]*compact/s)
    expect(library).toMatch(/<ReadingCard[^>]*compact[^>]*:since="sinceOf\(entry\)"/s)
    // Home's card call keeps no compact attribute.
    const home = read('app/pages/index.vue')
    expect(home).not.toContain('compact')
  })

  it('matches Home card height with tighter gaps and padding, keeping the since line and actions', () => {
    expect(card).toContain('min-height: calc(var(--size-cover-lg) * 1.5 + 2 * var(--spacing-inset));')
    expect(card).toMatch(/\[data-density='compact'\]\s*\{[^}]*gap: var\(--spacing-ms\);[^}]*padding: var\(--spacing-ms\);/s)
    expect(card).toMatch(/\[data-density='compact'\] \.card-since\s*\{[^}]*margin-top: var\(--spacing-xxs\);/s)
    expect(card).toMatch(/\[data-density='compact'\] \.card-bar\s*\{[^}]*padding-top: var\(--spacing-xs\);/s)
    expect(card).toMatch(/\[data-density='compact'\] \.card-footer\s*\{[^}]*gap: var\(--spacing-xs\);[^}]*padding-top: var\(--spacing-xs\);/s)
    expect(card).toMatch(/\[data-density='compact'\] \.card-action\s*\{[^}]*padding-inline: var\(--spacing-sm\);/s)
    // Everything the Library card must keep stays in the one shared component.
    expect(card).toContain(':data-testid="`${scope}.entrySince`"')
    expect(card).toContain(':data-testid="`${scope}.progressBar`"')
    expect(card).toContain(':data-testid="`${scope}.progressPercent`"')
    expect(card).toContain(':data-testid="`${scope}.${action}`"')
  })
})

describe('Library unified Filter & sort sheet', () => {
  const sheet = read('app/components/library/FilterSheet.vue')

  it('uses the UI base friends-style title header and a pinned Apply footer', () => {
    expect(sheet).toContain('header-mode="fixed"')
    expect(sheet).toContain('header-layout="title"')
    expect(sheet).toContain('max-height="85dvh"')
    expect(sheet).toContain(':title="t(\'library.view.sheetTitle\')"')
    expect(sheet).toContain('testid="libraryFilter"')
    expect(sheet).toContain('<template #footer>')
    expect(sheet).toMatch(/<UiButton\s+block\s+data-testid="libraryFilter\.action"/s)
    expect(sheet).not.toContain('libraryFilter.cancel')
    expect(sheet).not.toContain(':action="t(\'library.view.apply\')"')
  })

  it('puts sort pills at the top, keeps every facet and its testid, and commits both on Apply', () => {
    expect(sheet).toContain("import {")
    expect(sheet).toContain('SORTS,')
    expect(sheet).toContain('defaultSort,')
    expect(sheet).toContain('isDefaultSort,')
    expect(sheet).toContain('naturalDir,')
    expect(sheet).toContain('sortFor,')
    expect(sheet).toContain('data-testid="libraryFilter.sort"')
    expect(sheet).toContain('t(\'library.view.sortTitle\')')
    expect(sheet).toContain('data-testid="`libraryFilter.sort.${key}`"')
    expect(sheet).toContain('data-testid="`libraryFilter.sort.${key}.dir`"')
    expect(sheet).toContain('@click="chooseSort(key)"')
    expect(sheet).toContain('emit(\'apply\', clone(draft.value))')
    expect(sheet).toContain('sort: { ...defaultSort(props.status) }')
    for (const facet of ['status', 'author', 'rating', 'year', 'pages', 'genre']) {
      expect(sheet).toContain(`facet === '${facet}'`)
    }
    expect(sheet).toContain('testid="libraryFilter"')
    for (const id of ['libraryFilter.count', 'libraryFilter.clear', 'libraryFilter.authorSearch', 'libraryFilter.author', 'libraryFilter.rating.unrated', 'libraryFilter.year', 'libraryFilter.pagesMin', 'libraryFilter.pagesMax', 'libraryFilter.genre', 'libraryFilter.sort', 'libraryFilter.action']) {
      expect(sheet).toContain(`data-testid="${id}"`)
    }
  })

  it('lays out the sticky summary, roomier pill rows, filled author search and 16 px page fields', () => {
    expect(sheet).toContain('class="filter-summary')
    expect(sheet).toMatch(/\.filter-summary\s*\{[^}]*position: sticky;[^}]*top: 0;[^}]*z-index: 2;/s)
    expect(sheet).toContain('gap-x-sm gap-y-ms')
    expect(sheet).toContain('rounded-field bg-fill px-md')
    expect(sheet).toContain('grid grid-cols-2 gap-md')
  })
})
