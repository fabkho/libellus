import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Edition change inside the Book layer stack (L1 nested): the sheet host passes
 * its own-above predicate (`useModalDepth > ownDepth`), never `useModalShown()`,
 * so the change waits only for child layers/reader/comics/confirm above it and
 * not for Book/Search/parent layers; the wait is bounded only on cover decode
 * and cancelled by `finish()` on route leave/unmount (no rAF loop/deadlock).
 * Reader's modal layer is registered (mounted closed, opened after mount) so
 * `useModalDepth` actually counts it while open and releases it on unmount.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

describe('edition change wait across nested layers', () => {
  it('useEditionChange waits for layers above, bounds decode, and cancels on leave/unmount', () => {
    const edition = read('composables/useEditionChange.ts')
    expect(edition).toContain('above: Readonly<Ref<boolean>>')
    expect(edition).toContain("const until = performance.now() + 2 * durationToken('sheet')")
    expect(edition).toContain('const ready = !cover || coverIn(cover)')
    expect(edition).toContain('if (!parts.above.value && (ready || performance.now() > until)) go()')
    // Stale frame after finish/capture is ignored (no leaked rAF or dead copy).
    expect(edition).toContain('if (running !== motion) return')
    expect(edition).toContain('cancelAnimationFrame(running.frame)')
    expect(edition).toContain('onBeforeRouteLeave(() => finish())')
    expect(edition).toContain('onBeforeUnmount(() => finish())')
    const editionCode = edition.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
    expect(editionCode).not.toContain('useModalShown')
  })

  it('the sheet host computes layersAbove from its own layer depth and forwards it to the body', () => {
    const sheet = read('components/book/DetailSheet.vue')
    expect(sheet).toContain('const depth = useModalDepth()')
    expect(sheet).toContain('const ownDepth = ref(depth.value + 1)')
    expect(sheet).toContain('const layersAbove = computed(() => depth.value > ownDepth.value)')
    expect(sheet).toContain('ownDepth.value = depth.value')
    expect(sheet).toMatch(/function onReady\(elements: \{ panel: HTMLElement; body: HTMLElement; header: HTMLElement \}\) \{[\s\S]*?ownDepth\.value = depth\.value/)
    expect(sheet).toContain(':layers-above="layersAbove"')
    expect(sheet).toContain(':layer-href="current.href"')
    const content = read('composables/useBookDetailContent.ts')
    expect(content).toContain('const modalAbove = useModalShown()')
    expect(content).toContain('const layersAbove = inputs.layersAbove ?? modalAbove')
  })

  it('the reader layer is counted in the stack while open and released when it unmounts', () => {
    const reader = read('components/reader/Reader.vue')
    expect(reader).toContain('const { level, isTop } = useModalLayer(open')
    expect(reader).toContain('const open = ref(false)')
    expect(reader).toMatch(/onMounted\(async \(\) => \{[\s\S]*?open\.value = true/)
    expect(reader).toContain("emit('closed')")
    const comic = read('components/comics/ComicReader.vue')
    expect(comic).toContain('const { level, isTop } = useModalLayer(modalOpen')
    expect(comic).toContain('modalOpen.value = props.open')
    // Base releases shown layers on unmount; the host unmounts on @closed after close().
    const host = read('components/book/DetailReader.vue')
    expect(host).toContain('@closed="emit(\'closed\')"')
  })
})
