import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LAYER_FLIGHT_OFFSET, PAGE_LOADER_Z, layerFlightZ, layerLoaderZ, layerSurfaceZ } from '../app/utils/readerLayer'

/**
 * Nested reader layers (L1): Reader, ComicReader and the comic loading room
 * order themselves in the shared modal-layer ranks instead of fixed z-35/36/60
 * constants, so a reader opened over the Book sheet is visible above it, its
 * child sheets stay above it, and Back/Escape stay owned by the top layer.
 * Progress/save runs before the leave flight and `closed` is emitted once even
 * when the close animation is cancelled.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

describe('reader layer stacking', () => {
  it('places a reader surface and its flight above the layer below and below the next child scrim', () => {
    // Base Sheet ranks from @fabkho/ui v0.17.0: scrim 40 + level * 20, panel 50 + level * 20.
    const scrim = (level: number) => 40 + level * 20
    for (const level of [0, 1, 2, 3]) {
      expect(layerSurfaceZ(level)).toBe(50 + level * 20)
      if (level > 0) expect(layerSurfaceZ(level)).toBeGreaterThan(50 + (level - 1) * 20)
      expect(layerFlightZ(level)).toBe(layerSurfaceZ(level) + LAYER_FLIGHT_OFFSET)
      expect(layerFlightZ(level)).toBeLessThan(scrim(level + 1))
    }
    // A Reader over a Book sheet: Book panel 50, reader 70, flight 74, reader's child sheet scrim 80.
    expect(layerSurfaceZ(0)).toBe(50)
    expect(layerSurfaceZ(1)).toBe(70)
    expect(layerFlightZ(1)).toBe(74)
    expect(scrim(2)).toBe(80)
    // A reader in the standalone page keeps the ordered rank 0 (above Search palette 40).
    expect(layerSurfaceZ(0)).toBe(50)
  })

  it('keeps the comic loading room above its Book host panel and below the next layer scrim', () => {
    expect(layerLoaderZ(0)).toBe(PAGE_LOADER_Z)
    expect(layerLoaderZ(0)).toBe(60)
    // Book sheet open (depth 1, level 0): loader 54 > panel 50, < next scrim 60.
    expect(layerLoaderZ(1)).toBe(54)
    expect(layerLoaderZ(1)).toBeGreaterThan(50)
    expect(layerLoaderZ(1)).toBeLessThan(60)
    // Book sheet over another layer (Book level 1, panel 70): loader 74 < child scrim 80.
    expect(layerLoaderZ(2)).toBe(74)
    expect(layerLoaderZ(2)).toBeGreaterThan(70)
    expect(layerLoaderZ(2)).toBeLessThan(80)
  })

  it('Reader/ComicReader read useModalLayer level and style their roots/flight; no fixed z-35/36', () => {
    const reader = read('components/reader/Reader.vue')
    expect(reader).toContain('const { level, isTop } = useModalLayer(open')
    expect(reader).toContain(':style="{ zIndex: layerSurfaceZ(level) }"')
    expect(reader).toContain(':style="{ zIndex: layerFlightZ(level) }"')
    expect(reader).not.toContain('z-35')
    expect(reader).not.toContain('z-36')

    const comic = read('components/comics/ComicReader.vue')
    expect(comic).toContain('import { layerSurfaceZ } from \'~/utils/readerLayer\'')
    expect(comic).toContain('const { level, isTop } = useModalLayer(modalOpen')
    expect(comic).toContain(':style="{ zIndex: layerSurfaceZ(level) }"')
    expect(comic).not.toContain('z-35')

    const host = read('components/book/DetailReader.vue')
    expect(host).toContain('import { layerLoaderZ } from \'~/utils/readerLayer\'')
    expect(host).toContain('const loaderZ = computed(() => layerLoaderZ(depth.value))')
    expect(host).toContain(':style="{ zIndex: loaderZ }"')
    expect(host).not.toContain('z-index: 60')
  })
})

describe('reader modal layer, single owner and clean leave', () => {
  it('Reader mounts closed and opens after mount so useModalLayer registers the layer, inert and Back', () => {
    const reader = read('components/reader/Reader.vue')
    expect(reader).toContain('const open = ref(false)')
    expect(reader).toMatch(/onMounted\(async \(\) => \{[\s\S]*?open\.value = true[\s\S]*?window\.addEventListener\('keydown', onKey, true\)/)
    expect(reader).not.toContain('const open = ref(true)')
    // Existing nested Back owners and reader session lifecycle stay.
    expect(reader).toContain('useBackDismiss(endShown, () => (endShown.value = false))')
    expect(reader).toContain('useBackDismiss(chrome, () => (chrome.value = false))')
    expect(reader).toContain('useBackDismiss(scrubbing, () => (scrubbing.value = false))')
    expect(reader).toContain('useReaderSession({')
    expect(reader).not.toContain('layerHref')
    // Page/non-owner reader keeps its teleported modal root and test id.
    expect(reader).toContain('<Teleport to="body">')
    expect(reader).toContain('data-testid="reader"')
    expect(reader).toContain('window.removeEventListener(\'keydown\', onKey, true)')
  })

  it('saves progress and place before the leave flight and emits closed once even when animation is cancelled', () => {
    const reader = read('components/reader/Reader.vue')
    const closeStart = reader.indexOf('async function close() {')
    const close = reader.slice(closeStart, reader.indexOf('\n// ------------------------------------------------------------------ the screen kept on', closeStart))
    expect(close.indexOf('leave()')).toBeLessThan(close.indexOf('const hero ='))
    expect(close).toContain('try {')
    expect(close).toContain('} finally {')
    expect(close.indexOf("emit('closed')")).toBeGreaterThan(close.indexOf('} finally {'))
    expect(close).toContain('if (hidden) hidden.style.visibility = \'\'')
    expect(close).toContain('copy?.remove()')
    expect(close.match(/emit\('closed'\)/g)?.length).toBe(1)
  })

  it('top-layer Escape is consumed by the reader/comic layer so layers underneath keep state', () => {
    const reader = read('components/reader/Reader.vue')
    expect(reader).toContain('if (!isTop()) return')
    expect(reader).toContain('event.stopImmediatePropagation()')
    const comic = read('components/comics/ComicReader.vue')
    expect(comic).toContain('if (!isTop()) return')
    expect(comic).toContain('event.stopPropagation()')
  })

  it('extracted Book reader host keeps both engines lazy and ports all reader controls out of the sheet body', () => {
    const host = read('components/book/DetailReader.vue')
    expect(host).toContain("defineAsyncComponent(() => import('~/components/reader/Reader.vue'))")
    expect(host).toContain("defineAsyncComponent(() => import('~/components/comics/comic-shared').then((module) => module.default))")
    expect(host).toContain('<Teleport to="body">')
    expect(host).toContain('data-testid="book.comicOpening"')
    expect(host).toContain('data-testid="book.comicReadFailed"')
    expect(host).toContain('testid="book.approxResume"')
    expect(host).toContain('data-testid="book.approxJump"')
    expect(host).toContain('data-testid="book.approxStart"')
    expect(host).toContain("emit('closed')")
    expect(host).toContain("emit('settled', $event)")
    expect(host).toContain("emit('closeComic', 'close')")
    expect(host).toContain("emit('approximateJump')")
    expect(host).toContain("emit('approximateStart')")
    expect(host).toContain("'update:approximateOpen': [open: boolean]")
    // Nothing inside the sheet's scroller/swipe target: no sheet-body nesting or gesture listener.
    expect(host).not.toContain('data-sheet-body')
    expect(host).not.toContain('useSheetTouch')
    expect(host).not.toContain('useSwipeDown')
    expect(host).toContain('.comic-opening[data-room=\'black\']')
  })

  it('reader search and host loader stay out of base swipe and sheet scroll', () => {
    const search = read('components/reader/Search.vue')
    expect(search).toContain('data-no-swipe')
    const comicSearch = read('components/comics/ComicSearch.vue')
    expect(comicSearch).toContain('data-no-swipe')
    const host = read('components/book/DetailReader.vue')
    expect(host).not.toContain('[data-sheet-body]')
    expect(host).toContain("class=\"comic-opening")
  })
})
