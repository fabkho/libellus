import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TAB_BAR_MINIMIZED_SCALE, tabBarScale } from '@/utils/tabBar'

/**
 * The bar over the open Book sheet (docs/MOTION.md, "Tab bar over a Book sheet").
 * It stays visible and usable, scales uniformly about its bottom centre, and
 * grows back as the sheet closes (components/shell/TabBar.vue, layouts/tabs.vue).
 */
const bar = readFileSync(new URL('../app/components/shell/TabBar.vue', import.meta.url), 'utf8')
const layout = readFileSync(new URL('../app/layouts/tabs.vue', import.meta.url), 'utf8')

describe('the minimized tab bar over a Book sheet', () => {
  it('scales uniformly by a balanced factor that keeps every tab above a 44 px touch target', () => {
    expect(TAB_BAR_MINIMIZED_SCALE).toBeGreaterThanOrEqual(0.82)
    expect(TAB_BAR_MINIMIZED_SCALE).toBeLessThanOrEqual(0.86)
    expect(tabBarScale(true)).toBe(TAB_BAR_MINIMIZED_SCALE)
    expect(tabBarScale(false)).toBe(1)
    // 72 × 62 tabs and 26 px icons at the design's tokens.
    expect(72 * TAB_BAR_MINIMIZED_SCALE).toBeGreaterThanOrEqual(44)
    expect(62 * TAB_BAR_MINIMIZED_SCALE).toBeGreaterThanOrEqual(44)
    expect(26 * TAB_BAR_MINIMIZED_SCALE).toBeLessThan(26)
    expect(26 * TAB_BAR_MINIMIZED_SCALE).toBeGreaterThan(20)
  })

  it('is driven by the Book sheet lifecycle and the teleport host, not the page scroll', () => {
    expect(layout).toContain(':minimized="barMinimized"')
    expect(layout).toContain('watch([bookSheetOpen, () => bookTabHost.value]')
    expect(layout).toMatch(/if \(!open\) \{[\s\S]*?barMinimized\.value = false/)
    expect(layout).toMatch(/prefersReducedMotion\(\)[\s\S]*?barMinimized\.value = true/)
    expect(layout).toContain('requestAnimationFrame(() => {\n    barMinimizeFrame = requestAnimationFrame(() => {')
    expect(layout).toContain('onBeforeUnmount(cancelBarMinimizeFrame)')
  })

  it('draws the state with a uniform bottom-centre scale and token transition', () => {
    expect(bar).toContain('minimized?: boolean')
    expect(bar).toContain(':style="{ \'--tab-bar-scale\': tabBarScale(Boolean(minimized)) }"')
    expect(bar).toMatch(/minimized && 'minimized'/)
    expect(bar).toMatch(/overBook && 'over-book'/)
    expect(bar).toContain(':data-minimized="minimized || undefined"')
    expect(bar).toMatch(/\.bar \{[^}]*scale: var\(--tab-bar-scale, 1\);/)
    expect(bar).toMatch(/\.bar \{[^}]*transform-origin: 50% 100%;/)
    expect(bar).toMatch(/scale var\(--duration-standard\) var\(--ease-standard\)/)
    expect(bar).toMatch(/\.bar\.still\.over-book \{\s*transition: scale var\(--duration-standard\) var\(--ease-standard\);/)
    expect(bar).not.toMatch(/\.bar\.minimized \{[^}]*(width|height):/)
  })
})
