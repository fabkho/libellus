// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ref, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createBookDetailController, type BookDetailControllerOptions } from '../app/composables/useBookDetail'

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const BOOK_A = '11111111-1111-4111-8111-111111111111'

function setup(overrides: Partial<BookDetailControllerOptions> = {}) {
  const navigations: string[] = []
  let current = '/library'
  let currentFull = '/library'
  const controller = createBookDetailController({
    resolve: (to) => {
      const url = new URL(typeof to === 'string' ? to : '/', 'http://app.test')
      return { path: url.pathname, query: {}, fullPath: url.pathname }
    },
    currentPath: () => current,
    currentFullPath: () => currentFull,
    navigate: (to) => {
      navigations.push(String(to))
      current = `/book/${BOOK_A}`
      currentFull = current
    },
    memberId: ref('owner'),
    ownerId: () => 'owner',
    rollout: () => 'owner',
    wide: () => false,
    load: vi.fn(async () => ({}) as unknown as Component),
    id: () => 'req-1',
    restoreFocus: () => {},
    ...overrides,
  })
  return { controller, navigations }
}

describe('dev Book presentation switch', () => {
  it('turns ordinary Book links into the Astra page when the sheet is disabled', async () => {
    const sheet = setup({ sheetEnabled: () => false })
    expect(sheet.controller.canOpen(`/book/${BOOK_A}`)).toBe(false)
    expect(sheet.controller.take(`/book/${BOOK_A}`)).toBe(false)
    expect(await sheet.controller.openBook(`/book/${BOOK_A}`)).toBe('navigated')
    expect(sheet.navigations).toEqual([`/book/${BOOK_A}`])
  })

  it('keeps the Search preview sheet in page mode when the link forces the sheet', async () => {
    const sheet = setup({ sheetEnabled: () => false })
    expect(sheet.controller.canOpen(`/book/${BOOK_A}`, { forceSheet: true })).toBe(true)
    expect(sheet.controller.take(`/book/${BOOK_A}`, { forceSheet: true })).toBe(true)
    await vi.waitFor(() => expect(sheet.controller.open.value).toBe(true))
    expect(sheet.controller.request.value?.key).toBe(BOOK_A)
  })

  it('source contracts: dev-only switch on Home and Customization, Link passes forceSheet, controller reads the mode', () => {
    const link = read('components/book/Link.vue')
    const result = read('components/search/ResultRow.vue')
    const home = read('pages/index.vue')
    const customization = read('pages/profile/customization.vue')
    const toggle = read('components/shell/DevBookPresentationToggle.vue')
    const presentation = read('composables/useBookPresentation.ts')
    const host = read('composables/useBookDetail.ts')
    expect(link).toContain('forceSheet: props.sheet')
    expect(link).toContain('sheet?: boolean')
    expect(result).toContain('sheet: true')
    expect(home).toContain('<DevBookPresentationToggle />')
    expect(customization).toContain('<DevBookPresentationToggle />')
    expect(toggle).toContain('const dev = import.meta.dev')
    expect(toggle).toContain('v-if="dev"')
    expect(toggle).toContain('role="switch"')
    expect(toggle).toContain('data-testid="dev.bookPresentation.toggle"')
    expect(toggle).toContain('@click="toggle"')
    expect(presentation).toContain("const STORAGE_KEY = 'libellus.dev-book-presentation'")
    expect(presentation).toContain('mode.value')
    expect(presentation).toContain('localStorage.setItem(STORAGE_KEY, next)')
    expect(host).toContain('sheetEnabled: () => presentation.mode.value === \'sheet\'')
    expect(host).toContain('if (!context.forceSheet && options.sheetEnabled && !options.sheetEnabled()) return false')
    expect(read('pages/book/[key].vue')).toContain('presentation.page.value && bookSheetAllowed')
  })
})
