import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOOK_ROUTE_HOME, bookRouteOrigin, canHostBookOver } from '../app/utils/bookRouteHost'
import { bookRoutePending, clearBookRoutePending, queueBookRoute, shiftBookRoute } from '../app/composables/useBookRouteHost'

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const readRoot = (path: string) => readFileSync(join(web, path), 'utf8')

describe('book route host decisions', () => {
  it('uses a safe remembered origin or Home, and steps back only for a remembered history entry', () => {
    expect(BOOK_ROUTE_HOME).toBe('/')
    expect(bookRouteOrigin('/library?tab=finished')).toBe('/library?tab=finished')
    expect(bookRouteOrigin('/book/abc')).toBeNull()
    expect(bookRouteOrigin('/sign-in')).toBeNull()
    expect(bookRouteOrigin('//evil.test/')).toBeNull()
    expect(canHostBookOver({ meta: { layout: 'tabs' }, matched: [{}] })).toBe(true)
    expect(canHostBookOver({ meta: { layout: 'tabs' }, matched: [] })).toBe(false)
    expect(canHostBookOver({ meta: { layout: false }, matched: [{}] })).toBe(false)
  })

  it('queues sheet opens and missing notices in order and clears on shell loss', () => {
    clearBookRoutePending()
    queueBookRoute({ kind: 'open', href: '/book/a?with=b', key: 'a', withMember: 'b', stepBack: true })
    queueBookRoute({ kind: 'missing', href: '/book/nope', stepBack: false })
    expect(bookRoutePending().value).toHaveLength(2)
    expect(shiftBookRoute()).toMatchObject({ kind: 'open', href: '/book/a?with=b', stepBack: true })
    expect(shiftBookRoute()).toMatchObject({ kind: 'missing', href: '/book/nope' })
    expect(shiftBookRoute()).toBeNull()
    queueBookRoute({ kind: 'missing', href: '/book/x', stepBack: false })
    clearBookRoutePending()
    expect(bookRoutePending().value).toEqual([])
  })
})

describe('book route host source contract', () => {
  const middleware = read('middleware/book-route.global.ts')
  const page = read('pages/book/[key].vue')
  const host = read('composables/useBookDetail.ts')
  const tabs = read('layouts/tabs.vue')

  it('redirects a direct /book/<key> to Home or the remembered origin and queues the sheet', () => {
    expect(middleware).toContain("if (session.status !== 'signedIn') return")
    expect(middleware).toContain('parseBookTarget(path, to.query)')
    expect(middleware).toContain('bookRouteOrigin(state?.back)')
    expect(middleware).toContain('canHostBookOver(from)')
    expect(middleware).toContain('return false')
    expect(middleware).toContain("queueBookRoute({ kind: 'open'")
    expect(middleware).toContain("queueBookRoute({ kind: 'missing'")
    expect(middleware).toContain('navigateTo(origin, { replace: true })')
    expect(middleware).toContain('stepBack')
    expect(middleware).not.toContain('bookSheetAllowed')
    expect(middleware).not.toContain('useBookPresentation')
  })

  it('keeps only a minimal /book/[key] host and wires queued opens in the shell', () => {
    expect(page).toContain("definePageMeta({ layout: false, screen: 'book' })")
    expect(page).toContain('data-testid="book.routeHost"')
    expect(page).not.toContain('BookDetailBody')
    expect(page).not.toContain('UiTopBar')
    expect(page).not.toContain('book.back')
    expect(host).toContain('bookRoutePending')
    expect(host).toContain('shiftBookRoute')
    expect(host).toContain('stepBackToOrigin')
    expect(host).toContain('drainBookRoute')
    expect(host).toContain('controller.reportMissing')
    expect(host).toContain('return \'failed\'')
    expect(tabs).toContain('<BookSheetFailure')
    expect(tabs).toContain(':failure="bookFailure"')
    expect(tabs).toContain('@retry="onBookRetry"')
    expect(tabs).toContain('@dismiss="onBookDismissFailure"')
  })

  it('shows a recoverable failure with Retry and Close and no history writer', () => {
    const failure = read('components/book/SheetFailure.vue')
    expect(failure).toContain('data-testid="book.sheetError"')
    expect(failure).toContain('data-testid="book.sheetError.retry"')
    expect(failure).toContain('data-testid="book.sheetError.close"')
    expect(failure).toContain('role="alert"')
    expect(failure).toContain('book.errorTitle')
    expect(failure).toContain('book.missingTitle')
    expect(failure).toContain('book.retry')
    expect(failure).not.toMatch(/router\.|history\.|pushState|replaceState|useBackDismiss/)
  })

  it('removes the owner toggle, old presentation modules, rollout flag and old page', () => {
    for (const removed of [
      'components/customization/BookOpen.vue',
      'composables/useBookPresentation.ts',
      'utils/bookPresentation.ts',
    ]) {
      expect(existsSync(join(web, 'app', removed)), removed).toBe(false)
    }
    const customization = read('pages/profile/customization.vue')
    expect(customization).not.toContain('CustomizationBookOpen')
    expect(customization).not.toContain('useBookPresentation')
    expect(customization).not.toContain('bookOpen')
    const en = JSON.parse(readRoot('i18n/locales/en.json')) as { customization: Record<string, unknown> }
    const de = JSON.parse(readRoot('i18n/locales/de.json')) as { customization: Record<string, unknown> }
    expect(en.customization.bookOpen).toBeUndefined()
    expect(en.customization.bookOpenOption).toBeUndefined()
    expect(de.customization.bookOpen).toBeUndefined()
    expect(de.customization.bookOpenOption).toBeUndefined()
    const config = readRoot('nuxt.config.ts')
    expect(config).not.toContain('NUXT_PUBLIC_BOOK_SHEET')
    expect(config).not.toContain('bookSheet:')
    expect(config).toContain('shelfOwnerId:')
  })

  it('wires profile, friend and year shelves and the full-screen stack to the Book sheet', () => {
    const stage = read('components/shelf/Stage.vue')
    expect(stage).toContain('bookSheet?: MemberShelfBookSheet | null')
    expect(stage).toContain("import { useBookDetail } from '~/composables/useBookDetail'")
    expect(stage).toContain('useBookPick()')
    expect(stage).toContain('bookDetail.canOpen(href)')
    expect(stage).toContain('putAway()')
    expect(stage).toContain("bookDetail.openBook(href, { origin: sheet.origin, trigger })")
    expect(read('pages/profile/shelf.vue')).toContain(':book-sheet="shelfBookSheet"')
    expect(read('pages/friends/[member]/shelf.vue')).toContain(':book-sheet="shelfBookSheet"')
    expect(read('components/profile/Shelf.vue')).toContain(':book-sheet="shelfBookSheet"')
    expect(read('pages/friends/[member]/index.vue')).toContain(':book-sheet="shelfBookSheet"')
    expect(read('components/shelf/YearRow.vue')).toContain(':book-sheet="bookSheet ?? null"')
    expect(read('pages/profile/[year].vue')).toContain(':book-sheet="shelfBookSheet"')
  })
})
