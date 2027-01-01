import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createBookDetailController } from '../app/composables/useBookDetail'
import { resetBookSheetScroll } from '../app/composables/useBookSheetScroll'
import {
  bookNotesBasePath,
  clearBookNotesReturn,
  isKeptNotesPath,
  peekBookNotesReturn,
  rememberBookNotesReturn,
  takeBookNotesReturn,
  trimBookNotesPath,
} from '../app/utils/bookNotesReturn'

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const visit = {
  memberId: 'member-1',
  notesPath: '/notes/book-a',
  notesBasePath: '/notes/book-a',
  originFullPath: '/library',
  href: '/book/book-a',
  key: 'book-a',
  origin: 'standard' as const,
  scroll: 421,
  aboutExpanded: true,
}

describe('Book → Notes → Back return memory', () => {
  it('reads only a concrete Notes book base and trims trailing slashes', () => {
    expect(bookNotesBasePath('/notes/book-a')).toBe('/notes/book-a')
    expect(bookNotesBasePath('/notes/book-a/chapter-1?focus=end')).toBe('/notes/book-a')
    expect(bookNotesBasePath('/notes/')).toBeNull()
    expect(bookNotesBasePath('/notes')).toBeNull()
    expect(bookNotesBasePath('/book/book-a')).toBeNull()
    expect(trimBookNotesPath('/notes/book-a///')).toBe('/notes/book-a')
    expect(trimBookNotesPath('/')).toBe('/')
  })

  it('keeps one in-memory visit, peeks without consuming, takes once and clears', () => {
    clearBookNotesReturn()
    rememberBookNotesReturn(visit)
    expect(peekBookNotesReturn()).toEqual(visit)
    expect(takeBookNotesReturn()).toEqual(visit)
    expect(peekBookNotesReturn()).toBeNull()
    expect(takeBookNotesReturn()).toBeNull()
    rememberBookNotesReturn(visit)
    clearBookNotesReturn()
    expect(peekBookNotesReturn()).toBeNull()
  })

  it('matches the Notes overview and its chapter paths but not a sibling path', () => {
    expect(isKeptNotesPath('/notes/book-a', visit)).toBe(true)
    expect(isKeptNotesPath('/notes/book-a/chapter-1', visit)).toBe(true)
    expect(isKeptNotesPath('/notes/book-a-other', visit)).toBe(false)
    expect(isKeptNotesPath('/library', visit)).toBe(false)
  })
})

describe('Book sheet scroll restore', () => {
  it('scrolls the restored sheet to the remembered offset and defaults to the top', () => {
    const root = { scrollTo: vi.fn(), scrollTop: 99 } as unknown as HTMLElement
    resetBookSheetScroll(root, 421)
    expect(root.scrollTo).toHaveBeenCalledWith({ top: 421 })
    resetBookSheetScroll(root)
    expect(root.scrollTo).toHaveBeenLastCalledWith({ top: 0 })
    const fallback = { scrollTop: 99 } as unknown as HTMLElement
    resetBookSheetScroll(fallback, 64)
    expect(fallback.scrollTop).toBe(64)
  })

  it('the host restores the sheet without rise or flight replay', () => {
    const sheet = read('components/book/DetailSheet.vue')
    expect(sheet).toContain('const shelfMotion = computed(() => !current.value?.restore && usesShelfFlightMotion(current.value))')
    expect(sheet).toContain('scroll: () => current.value?.restore?.scroll')
    expect(sheet).toContain(':restore="current.restore ?? null"')
  })
})

describe('Notes handoff and scrim source contracts', () => {
  const sheet = read('components/book/DetailSheet.vue')
  const host = read('composables/useBookDetail.ts')

  it('captures only the Notes link click inside the open Book sheet, including its scroll and origin', () => {
    expect(sheet).toContain('@click.capture="rememberNotesLink"')
    expect(sheet).toContain("target.closest<HTMLAnchorElement>('a[href]')")
    expect(sheet).toContain("target.hasAttribute('download')")
    expect(sheet).toContain('router.resolve(raw)')
    expect(sheet).toContain('bookNotesBasePath(resolved.path)')
    expect(sheet).toContain('scroll: bodyEl.value.scrollTop')
    expect(sheet).toContain('aboutExpanded: Boolean(body.value?.aboutExpanded)')
    expect(sheet).toContain(':restore-about-expanded="current.restore?.aboutExpanded ?? false"')
    expect(sheet).toContain('originFullPath: trimBookNotesPath(route.fullPath)')
    expect(sheet).toContain('rememberBookNotesReturn({')
  })

  it('restores only after a real Back whose origin and forward Notes entry match, with no member change', () => {
    expect(host).toContain('watch(\n    memberId,\n    (next, before) => {\n      if (next !== before) clearBookNotesReturn()')
    expect(host).toContain('if (isKeptNotesPath(fullPath, kept)) return')
    expect(host).toContain('if (trimBookNotesPath(fullPath) !== kept.originFullPath)')
    expect(host).toContain("window.history.state as { forward?: unknown }")
    expect(host).toContain('if (forward !== kept.notesPath)')
    expect(host).toContain('await untilRouteStill(fullPath)')
    expect(host).toContain('restore: { scroll: visit.scroll, aboutExpanded: visit.aboutExpanded ?? false }')
    expect(host).toContain('restore: context.restore')
  })

  it('captures the restored origin context on Notes restore and marks navigation closes as leaf', () => {
    expect(host).toContain('const origin = originContext()')
    expect(host).toContain('...(originValue !== undefined ? { originContext: originValue } : {})')
    expect(host).toContain("if (to.fullPath !== from.fullPath) {\n      pendingNavigation = { to, fromPath: from.fullPath }\n      controller.markCloseReason('navigation')")
    expect(sheet).toContain('bookSheetOriginContext(currentPageContext(), searchStore.isOpen, searchStore)')
    expect(sheet).toContain('originContext: sheetOriginContext')
  })

  it('morphs the constant full-viewport panel with clip-path/transform only and hides the grabber once expanded', () => {
    expect(sheet).toContain('@media (width < 48rem) and (prefers-reduced-motion: no-preference)')
    expect(sheet).toContain('@supports (animation-timeline: --book-sheet-scroll)')
    expect(sheet).toContain('animation: book-sheet-expand linear both;')
    expect(sheet).toContain('animation: book-sheet-grabber linear both;')
    expect(sheet).toContain('@keyframes book-sheet-grabber')
    expect(sheet).toContain('--book-sheet-rest-side: max(var(--book-pager-inset, 0px), (100vw - var(--size-max-content)) / 2);')
    expect(sheet).toContain('top: 0;')
    expect(sheet).toContain('height: 100dvh;')
    expect(sheet).toContain('max-width: none;')
    expect(sheet).toContain('border-radius: 0;')
    expect(sheet).toContain('box-shadow: none;')
    expect(sheet).toContain('clip-path: inset(var(--book-sheet-rest-top) var(--book-sheet-rest-side) 0 round var(--radius-book-sheet) var(--radius-book-sheet) 0 0);')
    expect(sheet).toContain('clip-path: inset(0 round 0);')
    expect(sheet).toContain('padding-top: calc(var(--book-controls) + var(--book-sheet-rest-top));')
    expect(sheet).toContain('@keyframes book-sheet-header-in')
    expect(sheet).toContain('@keyframes book-sheet-header-side')
    expect(sheet).toContain('@keyframes book-sheet-atmosphere')
    expect(sheet).not.toContain('@keyframes book-sheet-title')
    expect(sheet).not.toContain('@keyframes book-sheet-surface-comp')
    const keyframes = sheet.slice(sheet.indexOf('@keyframes book-sheet-expand'), sheet.indexOf('@media (prefers-reduced-transparency'))
    expect(keyframes).not.toMatch(/\b(?:top|max-width|padding-top|border-radius)\s*:/)
  })

  it('keeps the Book scrim translucent with a static tokenized backdrop blur and opaque fallbacks', () => {
    expect(sheet).toContain('background: color-mix(in srgb, var(--color-scrim) 68%, transparent);')
    expect(sheet).toContain('-webkit-backdrop-filter: blur(calc(var(--blur-chrome) * 0.75)) saturate(1.15);')
    expect(sheet).toContain('backdrop-filter: blur(calc(var(--blur-chrome) * 0.75)) saturate(1.15);')
    expect(sheet).not.toContain('--sheet-progress')
    expect(sheet).toContain("html[data-glass='off'] [data-testid='book.sheet.scrim']")
    expect(sheet).toContain("html[data-glass='off'] [data-testid='book.sheet.scrim'] {\n  background: var(--color-surface-stage);")
    expect(sheet).not.toContain('color-mix(in srgb, var(--color-surface-stage) 36%, var(--color-scrim))')
    expect(sheet).toContain('@media (prefers-reduced-transparency: reduce)')
    const reduced = sheet.slice(sheet.indexOf('@media (prefers-reduced-transparency: reduce)'))
    expect(reduced).toMatch(/\[data-testid='book\.sheet\.scrim'\] \{\s*background: var\(--color-surface-stage\);/)
  })

  it('blocks taps in the compact header and keeps the progressive veil with opaque fallbacks', () => {
    expect(sheet).toContain("[data-testid='book.sheet.header'][data-compact] {\n  pointer-events: auto;")
    for (const factor of ['0.045', '0.13', '0.34', '0.9']) {
      expect(sheet).toContain(`backdrop-filter: blur(calc(var(--blur-chrome) * ${factor}));`)
    }
    expect(sheet).toContain("[data-testid='book.sheet.header'][data-compact] .book-sheet-veil > *")
    expect(sheet).toContain("html[data-glass='off'] .book-sheet-veil__fallback")
    expect(sheet).toContain('linear-gradient(to bottom, var(--color-surface-sheet) 0%, var(--color-surface-sheet) 48%, transparent 100%)')
    expect(sheet).not.toContain('--book-compact-backing')
  })

  it('restores expanded About from the visit and resets locally on a true key change', () => {
    const body = read('components/book/DetailBody.vue')
    const about = read('components/book/DetailAbout.vue')
    expect(sheet).toContain(':restore-about-expanded="current.restore?.aboutExpanded ?? false"')
    expect(body).toContain(':restore-expanded="restoreAboutExpanded"')
    expect(body).toContain('@expanded="aboutExpanded = $event"')
    expect(body).toContain('restoreAboutExpanded?: boolean')
    expect(body).toContain('aboutExpanded,')
    expect(about).toContain('restoreExpanded?: boolean')
    expect(about).toContain('watch(() => props.restoreExpanded, (value) => { if (value) expanded.value = true }, { immediate: true })')
    expect(about).toContain("watch(expanded, (value) => emit('expanded', value), { immediate: true, flush: 'sync' })")
    expect(about).toContain('const expanded = ref(false)\nwatch(() => props.bookKey, () => (expanded.value = false))')
  })
})

describe('Notes restore origin context', () => {
  it('captures the restored origin context on the restore open and blocks navigation close reasons', async () => {
    let context = '/library|page'
    const controller = createBookDetailController({
      resolve: (to) => {
        const url = new URL(typeof to === 'string' ? to : ((to as { path?: string }).path ?? '/'), 'http://app.test')
        return { path: url.pathname, query: {}, fullPath: url.pathname }
      },
      currentPath: () => '/library',
      currentFullPath: () => '/library',
      navigate: vi.fn(),
      memberId: ref<string | null>('member-1'),
      ownerId: () => 'member-1',
      rollout: () => 'all',
      wide: () => false,
      load: async () => ({}) as never,
      id: () => 'restore-1',
      originContext: () => context,
      restoreFocus: vi.fn(),
    })
    await controller.openBook('/book/11111111-1111-4111-8111-111111111111', { restore: { scroll: 320, aboutExpanded: true } })
    expect(controller.request.value?.originContext).toBe('/library|page')
    expect(controller.request.value?.restore).toEqual({ scroll: 320, aboutExpanded: true })
    context = '/library|search'
    controller.markCloseReason('navigation')
    controller.requestClose('ui')
    expect(controller.request.value?.closeReason).toBe('navigation')
    controller.afterLeave()
    controller.dispose()
  })
})
