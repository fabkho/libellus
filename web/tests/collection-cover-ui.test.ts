import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useCollectionCoverCrop } from '../app/composables/useCollectionCoverCrop'
import { verify } from '../scripts/i18n/verify.mjs'

/**
 * The Collection cover UI (M5): the crop helper's 2:3 state on top of M4's geometry,
 * the en/de copy for every input/store code, and the components'/pages' wiring
 * contracts (effective cover everywhere, cover sheet, crop, forget on delete).
 */

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const readJson = (name: string) => JSON.parse(readFileSync(join(web, 'i18n/locales', `${name}.json`), 'utf8')) as Record<string, unknown>
const must = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

function target() {
  return { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture: () => undefined }
}
function pointer(id: number, x: number, y: number): PointerEvent {
  return { pointerId: id, clientX: x, clientY: y, currentTarget: target() } as unknown as PointerEvent
}
function wheel(deltaY: number): WheelEvent {
  return { clientX: 150, clientY: 225, deltaY, currentTarget: target(), preventDefault: vi.fn() } as unknown as WheelEvent
}

describe('useCollectionCoverCrop', () => {
  it('opens centred on the 2:3 frame, keeps a 2:3 cut-out and draws the picture over the frame', () => {
    const crop = useCollectionCoverCrop(() => 300)
    expect(crop.rect()).toBeNull()
    expect(crop.placement()).toBeNull()
    expect(crop.frame.value).toEqual({ width: 300, height: 450 })

    crop.open({ width: 1600, height: 1200 })
    expect(crop.state).toMatchObject({ zoom: 1, x: -150, y: 0 })
    const placement = must(crop.placement())
    expect(placement.x).toBeLessThanOrEqual(0)
    expect(placement.y).toBeLessThanOrEqual(0)
    expect(placement.x + placement.width).toBeGreaterThanOrEqual(300)
    expect(placement.y + placement.height).toBeGreaterThanOrEqual(450)

    const rect = must(crop.rect())
    expect(rect.width / rect.height).toBeCloseTo(2 / 3, 6)
    expect(rect.x).toBeCloseTo(400, 6)
    expect(rect.y).toBeCloseTo(0, 6)
    expect(rect.height).toBeCloseTo(1200, 6)
  })

  it('pans by pointer and nudge with clamping, zooms around the frame centre, pinch and wheel', () => {
    const crop = useCollectionCoverCrop(() => 300)
    crop.open({ width: 1600, height: 1200 })
    crop.nudge(1000, 1000)
    expect(crop.state.x).toBe(0)
    expect(crop.state.y).toBe(0)
    const nudged = must(crop.placement())
    expect(nudged.x + nudged.width).toBeGreaterThanOrEqual(300)

    crop.open({ width: 1600, height: 1200 })
    crop.setZoom(2)
    expect(crop.state.zoom).toBe(2)
    const zoomed = must(crop.placement())
    expect(zoomed.width).toBeCloseTo(1200, 6)
    expect(zoomed.height).toBeCloseTo(900, 6)
    expect(zoomed.x).toBeCloseTo(-450, 6)
    expect(zoomed.y).toBeCloseTo(-225, 6)
    const rect = must(crop.rect())
    expect(rect.width / rect.height).toBeCloseTo(2 / 3, 6)

    crop.onPointerDown(pointer(1, 120, 120))
    crop.onPointerMove(pointer(1, 140, 130))
    crop.onPointerUp(pointer(1, 140, 130))
    expect(crop.state.x).toBeGreaterThan(-450)
    expect(crop.state.y).toBeGreaterThan(-225)

    crop.onPointerDown(pointer(1, 100, 100))
    crop.onPointerDown(pointer(2, 200, 100))
    crop.onPointerMove(pointer(1, 90, 100))
    crop.onPointerMove(pointer(2, 210, 100))
    const beforePinch = crop.state.zoom
    crop.onPointerMove(pointer(2, 230, 100))
    crop.onPointerUp(pointer(1, 90, 100))
    crop.onPointerUp(pointer(2, 230, 100))
    expect(crop.state.zoom).toBeGreaterThan(beforePinch)

    const event = wheel(-120)
    crop.onWheel(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(crop.state.zoom).toBeGreaterThan(beforePinch)
    expect(crop.state.zoom).toBeLessThanOrEqual(4)
  })

  it('resizes with the frame and ignores a cleared zoom value', () => {
    const width = ref(300)
    const crop = useCollectionCoverCrop(() => width.value)
    crop.open({ width: 1600, height: 1200 })
    crop.setZoom(2)
    const before = must(crop.rect())
    width.value = 240
    crop.resize(300, 240)
    expect(crop.frame.value).toEqual({ width: 240, height: 360 })
    const after = must(crop.rect())
    expect(after.width / after.height).toBeCloseTo(2 / 3, 6)
    expect(after.x).toBeCloseTo(before.x, 1)
    expect(after.y).toBeCloseTo(before.y, 1)
    const placement = must(crop.placement())
    expect(placement.x + placement.width).toBeGreaterThanOrEqual(240)
    expect(placement.y + placement.height).toBeGreaterThanOrEqual(360)
    crop.resize(240, 0)
    expect(crop.frame.value).toEqual({ width: 240, height: 360 })
  })
})

describe('collection cover copy', () => {
  const en = readJson('en')
  const de = readJson('de')
  const keys = [
    'collection.cover',
    'collectionCover.title',
    'collectionCover.choose',
    'collectionCover.replace',
    'collectionCover.remove',
    'collectionCover.removing',
    'collectionCover.file',
    'collectionCover.cropTitle',
    'collectionCover.hint',
    'collectionCover.area',
    'collectionCover.zoom',
    'collectionCover.zoomIn',
    'collectionCover.zoomOut',
    'collectionCover.save',
    'collectionCover.saving',
    'collectionCover.saved',
    'collectionCover.removed',
    'collectionCover.offline',
    'collectionCover.info',
    ...[
      'empty',
      'too_large',
      'invalid_type',
      'unreadable',
      'offline',
      'not_signed_in',
      'invalid_image',
      'cover_path_invalid',
      'cover_missing',
      'collection_missing',
      'unknown',
    ].map((code) => `collectionCover.error.${code}`),
  ]

  it('has every cover key in English and German, with no parity errors', () => {
    const lookup = (root: Record<string, unknown>, path: string) =>
      path.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), root)
    for (const key of keys) {
      expect(typeof lookup(en, key), `en ${key}`).toBe('string')
      expect(typeof lookup(de, key), `de ${key}`).toBe('string')
    }
    expect(verify(en, de).errors.filter((error: { key: string }) => error.key.startsWith('collectionCover.') || error.key === 'collection.cover')).toEqual([])
  })
})

describe('collection cover UI wiring', () => {
  it('shows the effective cover on lists, the Library row fan and the picker, falling back to the mosaic', () => {
    const face = read('components/collections/Face.vue')
    expect(face).toContain("import type { Book } from '~/data/books'")
    expect(face).toContain("size?: 'mosaic' | 'xs'")
    expect(face).toContain(':data-cover="kind"')
    expect(face).toContain('@error="broken = url ?? null"')
    expect(face).toContain('<CollectionsMosaic')
    expect(face).toContain('height: calc(3 * var(--size-cover-sm) + 3 * var(--spacing-xs))')

    const index = read('pages/collections/index.vue')
    expect(index).toContain("import { coverPathOf } from '~/data/collections'")
    expect(index).toContain('useCollectionCoverStore()')
    expect(index).toContain('coverStore.load(summary.id, coverPathOf(summary))')
    expect(index).toContain('<CollectionsFace')
    expect(index).toContain(':url="coverStore.urlOf(collection.id)"')
    expect(index).toContain('testid="collections.itemCover"')
    expect(index).toContain('height: calc(3 * var(--size-cover-sm) + 3 * var(--spacing-xs));')

    const link = read('components/collections/LibraryLink.vue')
    expect(link).toContain("import { coverPathOf } from '~/data/collections'")
    expect(link).toContain('useCollectionCoverStore()')
    expect(link).toContain('coverStore.load(summary.id, coverPathOf(summary))')
    expect(link).toContain('<CollectionsFace')
    expect(link).toContain(':url="face.url"')

    const picker = read('components/collections/PickerSheet.vue')
    expect(picker).toContain("import { coverPathOf, NAME_MAX } from '~/data/collections'")
    expect(picker).toContain('useCollectionCoverStore()')
    expect(picker).toContain('coverStore.load(collection.id, coverPathOf(collection))')
    expect(picker).toContain('<CollectionsFace')
    expect(picker).toContain(':url="coverStore.urlOf(collection.id)"')
    expect(picker).toContain('testid="picker.collectionCover"')
  })

  it('adds the Cover row, cover sheet and header face on the Collection page, and forgets on delete', () => {
    const page = read('pages/collections/[id].vue')
    expect(page).toContain('collectionOptions.cover')
    expect(page).toContain(':label="t(\'collection.cover\')"')
    expect(page).toContain('openCover')
    expect(page).toContain('<CollectionsCoverSheet')
    expect(page).toContain(':cover-path="coverPath"')
    expect(page).toContain(':covers="mosaicCovers"')
    expect(page).toContain('coverStore.load(value.id, coverPathOf(value))')
    expect(page).toContain('await coverStore.forget(id.value)')
    expect(page).toContain('v-if="coverPath"')
    expect(page).toContain('testid="collection.cover"')
    expect(page).toContain('const entries = computed(() => collection.value?.entries ?? [])')
  })

  it('builds the cover sheet and crop step from the M4 helpers and the Photo crop pattern', () => {
    const sheet = read('components/collections/CoverSheet.vue')
    expect(sheet).toContain('accept="image/*"')
    expect(sheet).toContain('loadCoverPicture(file)')
    expect(sheet).toContain('encodeCollectionCover(canvasCoverRaster(placed, rect))')
    expect(sheet).toContain('coverStore.save(props.collectionId, file)')
    expect(sheet).toContain('coverStore.remove(props.collectionId)')
    expect(sheet).toContain('CollectionCoverInputError')
    expect(sheet).toContain('URL.revokeObjectURL(picture.value.src)')
    expect(sheet).toContain('URL.revokeObjectURL(loaded.src)')
    expect(sheet).toContain('testid="coverSheet.preview"')
    expect(sheet).toContain('data-testid="coverSheet.choose"')
    expect(sheet).toContain('data-testid="coverSheet.remove"')
    expect(sheet).toContain('data-testid="coverSheet.offline"')
    expect(sheet).toContain('data-testid="coverSheet.error"')
    expect(sheet).toContain('t(`collectionCover.error.${problem.value}`)')
    expect(sheet).toContain('t(`collectionCover.error.${actionError.value}`)')
    expect(sheet).toContain(':offline="!online"')
    expect(sheet).toContain('size="mosaic"')
    expect(sheet).not.toContain('BookPicker')
    expect(sheet).not.toContain('openPicker')

    const crop = read('components/collections/CoverCrop.vue')
    expect(crop).toContain('useCollectionCoverCrop')
    expect(crop).toContain('COLLECTION_COVER_MAX_ZOOM')
    expect(crop).toContain('data-testid="coverSheet.area"')
    expect(crop).toContain('data-testid="coverSheet.picture"')
    expect(crop).toContain('data-testid="coverSheet.zoom"')
    expect(crop).toContain('data-testid="coverSheet.zoomIn"')
    expect(crop).toContain('data-testid="coverSheet.zoomOut"')
    expect(crop).toContain('@keydown="onFrameKey"')
    expect(crop).toContain('data-no-swipe')
    expect(crop).toContain('aria-valuetext="zoomPercent"')
  })
})
