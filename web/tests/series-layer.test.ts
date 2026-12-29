import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inheritLayerHref } from '#layers/ui/app/utils/layerHistory'

/**
 * Series inside the Book layer stack (L1 nested): the series sheet lives in
 * the hero (series/Line), so a Book sheet close, a Book replacement (new body
 * request id; plan Book B from A closes any child Series first) or an edition
 * change (new metadata key) unmounts it without a route change. Its store-held
 * sheet/edit must close rather than reopen inside the next Book; it inherits
 * the Book layer's address override so Back closes Series before Book.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

describe('series sheet lifecycle in the Book host', () => {
  it('clears the store-held series sheet and edit on unmount, while keeping the busy guard', () => {
    const sheet = read('components/series/Sheet.vue')
    expect(sheet).toContain("watch(\n  () => route.fullPath,\n  () => (series.sheet = null),\n)")
    expect(sheet).toContain('onBeforeUnmount(() => {')
    expect(sheet).toContain('series.sheet = null')
    expect(sheet).toMatch(/if \(!series\.busy\) \{[\s\S]*?series\.editing = null[\s\S]*?series\.error = null[\s\S]*?\}/)
    expect(sheet).not.toContain('useModalLayer(')
    expect(sheet).not.toContain('layerHref')
    expect(sheet).not.toContain('useBackDismiss(')
  })

  it('a child series layer inherits the nearest Book address override; an explicit child href wins', () => {
    const bookHref = '/book/11111111-1111-4111-8111-111111111111'
    const expected = [bookHref]
    // Series UiSheet at level 2 has no own layerHref: inherits the Book address at level 1.
    expect(inheritLayerHref(2, undefined, expected)).toBe(bookHref)
    expect(inheritLayerHref(2, '/book/22222222-2222-4222-8222-222222222222', expected)).toBe('/book/22222222-2222-4222-8222-222222222222')
    // A child cannot reset to the base address: no override below means no address.
    expect(inheritLayerHref(1, undefined, [])).toBeUndefined()
  })

  it('Book B from Book A gets a fresh request id (new body, scroll reset) and SeriesSheet unmount cleanup runs', () => {
    const controller = read('composables/useBookDetail.ts')
    // A different Book request uses a fresh id; DetailSheet keys the body by it so the next Book mounts fresh.
    expect(controller).toContain('const id = idOf()')
    expect(controller).toContain('id,')
    expect(controller).not.toContain('series')
    const detailSheet = read('components/book/DetailSheet.vue')
    expect(detailSheet).toContain(':key="current.id"')
    expect(detailSheet).toContain(':page-key="current.key"')
    const hero = read('components/book/HeroMetadata.vue')
    expect(hero).toContain('<SeriesLine')
    const line = read('components/series/Line.vue')
    expect(line).toContain('<SeriesSheet :entry="entry" />')
    expect(line).toContain('<SeriesEditSheet />')
    const body = read('components/book/DetailBody.vue')
    expect(body).toContain(':key="viewed ? identityOf(viewed) : key"')
  })
})
