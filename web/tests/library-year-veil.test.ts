import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The Library's sticky toolbar veil (pages/library.vue, docs/parity.md): source contracts that
 * browser checks cannot emulate here (prefers-reduced-transparency) or that protect the shared
 * shell (the toolbar reads the inset token, not env() itself, so the shell keeps one place for safe areas).
 */

const library = readFileSync(join(process.cwd(), 'app/pages/library.vue'), 'utf8')

describe('Library toolbar veil', () => {
  it('reads the safe-area top from the shell token, never env() in the screen', () => {
    expect(library).toContain('top: calc(var(--safe-area-top) + var(--library-toolbar-h, var(--size-touch)));')
    expect(library).toContain('height: var(--safe-area-top);')
    expect(library).not.toMatch(/env\(safe-area-inset/)
  })

  it('covers the strip with masked blur layers that fall back to the opaque surface', () => {
    expect(library).toMatch(/\.toolbar-veil\s*\{[^}]*position: fixed;[^}]*height: var\(--safe-area-top\);/s)
    expect(library).toContain('data-testid="library.toolbarVeil"')
    expect(library).toContain('pointer-events-none')
    expect(library).toContain('aria-hidden="true"')
    expect(library.match(/\.toolbar-veil__layer--\d\s*\{/g) ?? []).toHaveLength(4)
    expect(library).toMatch(/\.toolbar-veil__layer--\d\s*\{[^}]*backdrop-filter: blur\(calc\(var\(--blur-chrome\)/s)
    expect(library).toMatch(/\.toolbar-veil__layer--\d\s*\{[^}]*mask-image: linear-gradient/s)
    expect(library).toContain("html[data-glass='off'] .toolbar-veil__layer")
    expect(library).toContain("html[data-glass='off'] .toolbar-veil__fallback")
    expect(library).toContain('.toolbar-veil__fallback {\n  display: block;')
    expect(library).toContain('@media (prefers-reduced-transparency: reduce)')
    expect(library).not.toContain('year-veil')
  })

  it('renders the veil for the sticky toolbar on every loaded segment, not only Finished years', () => {
    expect(library).not.toContain('pinnedYears')
    expect(library).not.toContain('v-if="pinnedYears"')
    expect(library).toContain('class="library-toolbar"')
    const loaded = library.indexOf('v-else-if="library.loaded"')
    const veil = library.indexOf('data-testid="library.toolbarVeil"')
    const tabs = library.indexOf('data-testid="library.toolbar"')
    expect(veil).toBeGreaterThan(loaded)
    expect(tabs).toBeGreaterThan(veil)
  })
})
