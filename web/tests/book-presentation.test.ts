// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ref, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createBookDetailController, type BookDetailControllerOptions } from '../app/composables/useBookDetail'
import {
  BOOK_PRESENTATION_DEFAULT,
  BOOK_PRESENTATION_KEY,
  bookPresentationMode,
  isBookPresentationMode,
  parseBookPresentation,
  readBookPresentation,
  writeBookPresentation,
  type BookPresentationStorage,
} from '../app/utils/bookPresentation'

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const BOOK_A = '11111111-1111-4111-8111-111111111111'
const OWNER = '44444444-4444-4444-8444-444444444444'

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
    memberId: ref(OWNER),
    ownerId: () => OWNER,
    rollout: () => 'owner',
    wide: () => false,
    load: vi.fn(async () => ({}) as unknown as Component),
    id: () => 'req-1',
    restoreFocus: () => undefined,
    ...overrides,
  })
  return { controller, navigations }
}

function memoryStorage(): BookPresentationStorage & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  }
}

describe('owner Book opening preference', () => {
  it('defaults to the sheet and only lets the owner read a stored page choice', () => {
    expect(BOOK_PRESENTATION_DEFAULT).toBe('sheet')
    expect(BOOK_PRESENTATION_KEY).toBe('libellus-book-presentation')
    expect(bookPresentationMode(null, true)).toBe('sheet')
    expect(bookPresentationMode('page', true)).toBe('page')
    expect(bookPresentationMode('page', false)).toBe('sheet')
    expect(bookPresentationMode('sheet', false)).toBe('sheet')
    expect(isBookPresentationMode('sheet')).toBe(true)
    expect(isBookPresentationMode('page')).toBe(true)
    expect(isBookPresentationMode('soft')).toBe(false)
    expect(isBookPresentationMode(null)).toBe(false)
    expect(parseBookPresentation('page')).toBe('page')
    expect(parseBookPresentation('weird')).toBe('sheet')
    expect(parseBookPresentation(null)).toBe('sheet')
  })

  it('stores page and clears the key for the default sheet, and survives broken storage', () => {
    const storage = memoryStorage()
    expect(readBookPresentation(storage)).toBe('sheet')
    writeBookPresentation(storage, 'page')
    expect(storage.values.get(BOOK_PRESENTATION_KEY)).toBe('page')
    expect(readBookPresentation(storage)).toBe('page')
    writeBookPresentation(storage, 'sheet')
    expect(storage.values.has(BOOK_PRESENTATION_KEY)).toBe(false)
    expect(readBookPresentation(storage)).toBe('sheet')

    const broken: BookPresentationStorage = {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
      removeItem: () => { throw new Error('blocked') },
    }
    expect(readBookPresentation(broken)).toBe('sheet')
    expect(() => writeBookPresentation(broken, 'page')).not.toThrow()
  })

  it('turns ordinary Book links into the old Book page when the owner chooses page', async () => {
    const sheet = setup({ sheetEnabled: () => false })
    expect(sheet.controller.canOpen(`/book/${BOOK_A}`)).toBe(false)
    expect(sheet.controller.take(`/book/${BOOK_A}`)).toBe(false)
    expect(await sheet.controller.openBook(`/book/${BOOK_A}`)).toBe('navigated')
    expect(sheet.navigations).toEqual([`/book/${BOOK_A}`])
  })

  it('keeps the new sheet open for the default owner choice', async () => {
    const sheet = setup()
    expect(sheet.controller.canOpen(`/book/${BOOK_A}`)).toBe(true)
    expect(sheet.controller.take(`/book/${BOOK_A}`)).toBe(true)
    await vi.waitFor(() => expect(sheet.controller.open.value).toBe(true))
    expect(sheet.controller.request.value?.key).toBe(BOOK_A)
  })

  it('source contracts: owner-only tiles in Customization, no dev toggles, no forced sheet override', () => {
    const link = read('components/book/Link.vue')
    const result = read('components/search/ResultRow.vue')
    const home = read('pages/index.vue')
    const customization = read('pages/profile/customization.vue')
    const bookOpen = read('components/customization/BookOpen.vue')
    const presentation = read('composables/useBookPresentation.ts')
    const host = read('composables/useBookDetail.ts')
    const page = read('pages/book/[key].vue')
    expect(customization).toContain('<CustomizationBookOpen />')
    expect(customization).toContain("presentation.setMode('sheet')")
    expect(customization).not.toContain('DevBook')
    expect(bookOpen).toContain('v-if="isOwner"')
    expect(bookOpen).toContain('data-testid="customization.bookOpenSection"')
    expect(bookOpen).toContain('testid="customization.bookOpen"')
    expect(bookOpen).toContain('@update:model-value="setMode"')
    expect(bookOpen).toContain('t(`customization.bookOpenOption.${value}`)')
    expect(presentation).toContain('isShelfOwner(session.member?.id, config.shelfOwnerId)')
    expect(presentation).toContain('bookPresentationMode(stored.value, isOwner.value)')
    expect(presentation).not.toContain('import.meta.dev')
    expect(host).toContain("sheetEnabled: () => presentation.mode.value === 'sheet'")
    expect(host).toContain('if (options.sheetEnabled && !options.sheetEnabled()) return false')
    expect(host).not.toContain('forceSheet')
    expect(link).not.toContain('forceSheet')
    expect(link).not.toContain('sheet?: boolean')
    expect(result).not.toContain('sheet: true')
    expect(home).not.toContain('DevBook')
    expect(page).not.toContain('useBookPresentation')
    expect(page).not.toContain('book-card')
    for (const removed of ['components/shell/DevBookPresentationToggle.vue', 'components/shell/DevBookSheetSettleToggle.vue', 'composables/useBookSheetSettle.ts', 'utils/bookSheetSettle.ts']) {
      expect(existsSync(join(web, 'app', removed)), removed).toBe(false)
    }
  })
})
