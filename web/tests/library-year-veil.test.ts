import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The Library's sticky-year veil (pages/library.vue, docs/parity.md): source contracts that browser
 * checks cannot emulate here (prefers-reduced-transparency) or that protect the shared shell (the
 * year reads the inset token, not env() itself, so the shell keeps one place for safe areas).
 */

const library = readFileSync(join(process.cwd(), 'app/pages/library.vue'), 'utf8')

describe('Library sticky-year veil', () => {
  it('reads the safe-area top from the shell token, never env() in the screen', () => {
    expect(library).toContain('top: var(--safe-area-top);')
    expect(library).not.toMatch(/env\(safe-area-inset/)
  })

  it('covers the strip with masked blur layers that fall back to the opaque surface', () => {
    expect(library).toMatch(/\.year-veil\s*\{[^}]*position: fixed;[^}]*height: var\(--safe-area-top\);/s)
    expect(library).toContain('data-testid="library.yearVeil"')
    expect(library).toContain('pointer-events-none')
    expect(library).toContain('aria-hidden="true"')
    expect(library.match(/\.year-veil__layer--\d\s*\{/g) ?? []).toHaveLength(4)
    expect(library).toMatch(/\.year-veil__layer--\d\s*\{[^}]*backdrop-filter: blur\(calc\(var\(--blur-chrome\)/s)
    expect(library).toMatch(/\.year-veil__layer--\d\s*\{[^}]*mask-image: linear-gradient/s)
    expect(library).toContain('html[data-glass=\'off\'] .year-veil__layer')
    expect(library).toContain('html[data-glass=\'off\'] .year-veil__fallback')
    expect(library).toContain('.year-veil__fallback {\n  display: block;')
    expect(library).toContain('@media (prefers-reduced-transparency: reduce)')
  })

  it('only shows the veil where Finished groups years by date read', () => {
    expect(library).toContain("const pinnedYears = computed(() => years.value.some((group) => group.year !== null))")
    expect(library).toContain('v-if="pinnedYears"')
  })
})
