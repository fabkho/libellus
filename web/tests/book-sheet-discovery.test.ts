import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ref, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { squash } from './support/source'
import { bookOpenHref, bookSheetAllowed, parseBookTarget, type BookOpen } from '../app/utils/bookSheet'
import { createBookDetailController, type BookDetailControllerOptions } from '../app/composables/useBookDetail'
import { bookPathOf, linkOf } from '../app/utils/memberProfile'
import { bookWith } from '../app/utils/buddyPreselect'

/**
 * N3 discovery: the discovery/list Book paths that open the owner-gated Book sheet
 * through N1's BookLink/openBook. Source contracts cover every converted activation
 * and its protected/public boundary; the controller tests cover ?with=, Series
 * replacement, 2D both-read origin, unchanged parent route/scroll and legacy fallback.
 */

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const BOOK_A = '11111111-1111-4111-8111-111111111111'
const BOOK_B = '22222222-2222-4222-8222-222222222222'
const FRIEND = '33333333-3333-4333-8333-333333333333'
const OWNER = '44444444-4444-4444-8444-444444444444'

function resolveTarget(to: unknown) {
  const url = new URL(typeof to === 'string' ? to : ((to as { path?: string })?.path ?? '/'), 'http://app.test')
  const query: Record<string, unknown> = {}
  for (const [key, value] of url.searchParams) query[key] = value
  return { path: url.pathname, query, fullPath: `${url.pathname}${url.search}` }
}

function setup(overrides: Partial<BookDetailControllerOptions> = {}) {
  const memberId = overrides.memberId ?? ref<string | null>(OWNER)
  const navigations: string[] = []
  let current = '/profile'
  let currentFull = '/profile'
  const restored: BookOpen[] = []
  let sequence = 0
  const load = overrides.load ?? vi.fn(async () => ({}) as unknown as Component)
  const controller = createBookDetailController({
    resolve: resolveTarget as BookDetailControllerOptions['resolve'],
    currentPath: () => current,
    currentFullPath: () => currentFull,
    navigate: (to) => {
      const resolved = resolveTarget(to)
      navigations.push(resolved.fullPath)
      current = resolved.path
      currentFull = resolved.fullPath
    },
    memberId,
    ownerId: () => OWNER,
    rollout: () => 'owner',
    wide: () => false,
    load,
    id: () => `req-${++sequence}`,
    restoreFocus: (request) => restored.push(request),
    ...overrides,
  })
  return { controller, load, navigations, restored, get current() { return current } }
}

describe('N3 discovery Book target and eligibility helpers', () => {
  it('keeps ?with= on Book addresses, rejects unsupported or ambiguous query, and falls back to the page', () => {
    expect(bookWith(BOOK_A, FRIEND)).toBe(`/book/${BOOK_A}?with=${FRIEND}`)
    expect(parseBookTarget(`/book/${BOOK_A}`, { with: FRIEND })).toEqual({
      kind: 'sheet',
      key: BOOK_A,
      withMember: FRIEND,
      href: `/book/${BOOK_A}?with=${FRIEND}`,
    })
    expect(bookOpenHref(BOOK_A, FRIEND)).toBe(`/book/${BOOK_A}?with=${FRIEND}`)
    expect(parseBookTarget(`/book/${BOOK_A}`, { with: 'not-a-member' })).toEqual({ kind: 'page', reason: 'query' })
    expect(parseBookTarget(`/book/${BOOK_A}`, { with: [FRIEND, FRIEND] })).toEqual({ kind: 'page', reason: 'query' })
    expect(parseBookTarget(`/book/${BOOK_A}`, { foo: '1' })).toEqual({ kind: 'page', reason: 'query' })
    expect(parseBookTarget(`/book/${BOOK_A}`, {})).toEqual({
      kind: 'sheet',
      key: BOOK_A,
      withMember: undefined,
      href: `/book/${BOOK_A}`,
    })
  })

  it('preserves the manual/unverified privacy gates for foreign and own Book links', () => {
    expect(bookPathOf({ id: BOOK_A, manual: false })).toBe(`/book/${BOOK_A}`)
    expect(bookPathOf({ id: BOOK_A, manual: true })).toBeNull()
    expect(bookPathOf({ id: BOOK_A, manual: false, unverified: true })).toBeNull()
    expect(bookPathOf(linkOf({ id: BOOK_A, source: 'manual' }, true))).toBeNull()
    expect(bookPathOf(linkOf({ id: BOOK_A, source: 'manual' }, false))).toBe(`/book/${BOOK_A}`)
    expect(bookPathOf(linkOf({ id: BOOK_A, source: 'apple', unverified: true }, true))).toBeNull()
    expect(bookPathOf(linkOf({ id: BOOK_A, source: 'apple', unverified: false }, true))).toBe(`/book/${BOOK_A}`)
  })

  it('keeps the owner gate as owner/shelfOwnerId, off as a kill switch, and never defaults to all/public', () => {
    expect(bookSheetAllowed(undefined, OWNER, OWNER)).toBe(true)
    expect(bookSheetAllowed('owner', 'not-the-owner', OWNER)).toBe(false)
    expect(bookSheetAllowed('owner', null, OWNER)).toBe(false)
    expect(bookSheetAllowed('off', OWNER, OWNER)).toBe(false)
    expect(bookSheetAllowed('all', OWNER, OWNER)).toBe(true)
    expect(bookSheetAllowed('unknown-value', OWNER, OWNER)).toBe(true)
    expect(bookSheetAllowed('unknown-value', 'not-the-owner', OWNER)).toBe(false)
    const config = read('../nuxt.config.ts')
    expect(config).toContain("bookSheet: process.env.NUXT_PUBLIC_BOOK_SHEET ?? 'owner'")
    expect(config).toMatch(/shelfOwnerId[\s\S]*owner gate/i)
  })
})

describe('N3 discovery controller behavior', () => {
  it('opens an eligible discovery Book with ?with=, keeps route/DOM parent place and restores focus after close', async () => {
    const { controller, load, navigations, restored } = setup()
    const target = bookWith(BOOK_A, FRIEND)
    const trigger = {} as HTMLElement
    expect(controller.canOpen(target)).toBe(true)
    expect(await controller.openBook(target, { origin: 'standard', trigger })).toBe('opened')
    expect(controller.request.value).toMatchObject({
      key: BOOK_A,
      withMember: FRIEND,
      href: `/book/${BOOK_A}?with=${FRIEND}`,
      origin: 'standard',
      trigger,
    })
    expect(load).toHaveBeenCalledTimes(1)
    // The parent route (Reads/Tally/profile list) is never navigated or replaced while Book opens.
    expect(navigations).toEqual([])
    controller.requestClose('back')
    controller.afterLeave()
    expect(controller.request.value).toBeNull()
    expect(restored).toHaveLength(1)
    expect(navigations).toEqual([])
  })

  it('replaces Book A with Book B as one 2D request (fresh id, no stale ?with=), and edition replace keeps ?with=', async () => {
    const { controller, load } = setup()
    await controller.openBook(bookWith(BOOK_A, FRIEND), { origin: 'standard' })
    const opened = controller.request.value
    if (!opened) throw new Error('Fixture failed: no request')
    const firstId = opened.id
    expect(opened.withMember).toBe(FRIEND)
    // Series/author WorkRow taps another Book while the first is open: one detail layer, fresh request id.
    expect(await controller.openBook(`/book/${BOOK_B}`, { origin: 'standard' })).toBe('opened')
    const next = controller.request.value
    if (!next) throw new Error('Fixture failed: no request')
    expect(next.id).not.toBe(firstId)
    expect(controller.request.value).toMatchObject({ key: BOOK_B, href: `/book/${BOOK_B}`, origin: 'standard' })
    expect(next.withMember).toBeUndefined()
    expect(load).toHaveBeenCalledTimes(1)
    // Same target is a no-op; an edition change keeps the same request id and the supported query.
    expect(await controller.openBook(`/book/${BOOK_B}`, { origin: 'standard' })).toBe('ignored')
    await controller.openBook(bookWith(BOOK_A, FRIEND), { origin: 'standard' })
    const edition = controller.request.value
    if (!edition) throw new Error('Fixture failed: no request')
    const editionId = edition.id
    controller.replaceKey(BOOK_B)
    expect(controller.request.value).toMatchObject({ id: editionId, key: BOOK_B, href: `/book/${BOOK_B}?with=${FRIEND}` })
  })

  it('uses 2D standard origin for both-read reel open, never a shelf/3D origin', async () => {
    const { controller } = setup()
    const bookPath = bookPathOf({ id: BOOK_A, manual: false })
    if (!bookPath) throw new Error('Fixture failed: no book path')
    expect(await controller.openBook(bookPath, { origin: 'standard' })).toBe('opened')
    expect(controller.request.value?.origin).toBe('standard')
  })

  it('keeps legacy page navigation for non-owner, wide, unsupported query, standalone Book and failed lazy chunk', async () => {
    const member = setup({ memberId: ref('not-the-owner') })
    expect(member.controller.canOpen(`/book/${BOOK_A}`)).toBe(false)
    expect(member.controller.take(`/book/${BOOK_A}`)).toBe(false)
    expect(member.controller.preload(`/book/${BOOK_A}`)).toBe(false)
    expect(await member.controller.openBook(`/book/${BOOK_A}`, { origin: 'standard' })).toBe('navigated')
    expect(member.navigations).toEqual([`/book/${BOOK_A}`])
    expect(member.load).not.toHaveBeenCalled()

    const wide = setup({ wide: () => true })
    expect(await wide.controller.openBook(`/book/${BOOK_A}`, { origin: 'standard' })).toBe('navigated')
    expect(wide.load).not.toHaveBeenCalled()

    const query = setup()
    expect(await query.controller.openBook(`/book/${BOOK_A}?foo=1`, { origin: 'standard' })).toBe('navigated')
    expect(query.navigations).toEqual([`/book/${BOOK_A}?foo=1`])
    expect(query.load).not.toHaveBeenCalled()

    const fail = setup({
      load: vi.fn(async () => {
        throw new Error('chunk failed')
      }),
    })
    expect(await fail.controller.openBook(`/book/${BOOK_A}`, { origin: 'standard' })).toBe('navigated')
    expect(fail.navigations).toEqual([`/book/${BOOK_A}`])
    expect(fail.load).toHaveBeenCalledTimes(1)
    expect(fail.controller.request.value).toBeNull()
  })
})

describe('N3 discovery converted activation source contracts', () => {
  it('converts the discovery rows to BookLink / openBook and removes private page flightOf', () => {
    const files = [
      'components/author/WorkRow.vue',
      'components/home/FriendsFeature.vue',
      'components/home/FriendsRow.vue',
      'components/friends/FeedRow.vue',
      'components/friends/MemberBookLink.vue',
      'components/friends/WantToReadButton.vue',
      'components/friends/BuddySuggestions.vue',
      'components/profile/ReviewCard.vue',
    ]
    for (const file of files) {
      const source = read(file)
      expect(source, file).toContain('BookLink')
      expect(source, file).not.toContain('<UiPressLink')
      expect(source, file).not.toContain('v-on="flightOf(')
    }
    expect(read('components/author/WorkRow.vue')).toContain("resolveComponent('BookLink')")
    expect(read('components/author/WorkRow.vue')).toContain('bookDetail.openBook(`/book/${k}`')
    expect(read('components/author/WorkRow.vue')).toContain('@click="want($event)"')
    expect(read('components/author/WorkRow.vue')).toContain('@press="press"')
    expect(read('components/home/FriendsFeature.vue').match(/<BookLink/g)?.length).toBe(2)
    expect(read('components/home/FriendsRow.vue')).toContain("single ? BookLink : 'button'")
    expect(read('components/home/FriendsRow.vue')).toContain('@press="single && books.prefetch(single.id, single)"')
    expect(read('components/friends/FeedRow.vue').match(/<BookLink/g)?.length).toBe(2)
    expect(squash(read('components/friends/MemberBookLink.vue'))).toContain(squash('<BookLink v-if="to" :to="to"'))
    expect(read('components/friends/MemberBookLink.vue')).toContain('@press="books.prefetch(book.id)"')
    expect(read('components/friends/WantToReadButton.vue')).toContain('<BookLink')
    expect(read('components/friends/BuddySuggestions.vue')).toContain(':to="row.to"')
    expect(read('components/friends/BuddySuggestions.vue')).toContain(':data-reason="row.reason"')
    expect(read('components/friends/BothReadCaption.vue')).toContain("resolveComponent('BookLink')")
    expect(read('components/friends/BothReadCaption.vue')).toContain(":is=\"to ? BookLink : 'div'\"")
    expect(read('components/friends/BothReadCaption.vue')).toContain(':flight="false"')
    expect(read('components/profile/ReviewCard.vue').match(/<BookLink/g)?.length).toBe(2)
  })

  it('converts shared rows through MemberBookLink and keeps Reads/Tally sheets in place', () => {
    for (const file of [
      'components/profile/ReadRow.vue',
      'components/profile/MonthBooks.vue',
      'components/profile/ReviewRow.vue',
      'components/profile/Favourite.vue',
      'components/friends/MemberFinishedRow.vue',
      'components/friends/MemberWantSheet.vue',
      'components/friends/MemberCovers.vue',
      'components/friends/BothRead.vue',
      'components/friends/BothReadList.vue',
    ]) {
      expect(read(file), file).toContain('FriendsMemberBookLink')
    }
    expect(read('components/profile/ReadsSheet.vue')).toContain('<ProfileReadRow')
    expect(read('components/profile/ReadsSheet.vue')).toContain(':restore="restore"')
    expect(read('components/profile/ReviewsSheet.vue')).toContain('<ProfileReviewRow')
    expect(read('components/friends/MemberFinishedSheet.vue')).toContain('<FriendsMemberFinishedRow')
    expect(read('components/home/TallySheet.vue')).toContain('<ProfileReadsSheet')
    expect(read('components/home/TallySheet.vue')).toContain(':restore="restore"')
    // The parent's paged rows/scroll restore values stay untouched by the Book link.
    expect(read('components/profile/ReadsSheet.vue')).toContain('openingRows(props.restore?.shown)')
    expect(read('components/profile/Favourite.vue')).toContain(':link-to="to"')
  })

  it('converts ebooks, EntryPicker and Notes explicit Book CTAs, keeping null links and real fallback clicks', () => {
    const ebooks = read('pages/ebooks.vue')
    expect(ebooks).toContain('<BookLink')
    expect(ebooks).not.toContain('<UiPressLink')
    expect(ebooks).not.toContain('v-on="flightOf(')
    expect(ebooks).toContain(':to="entry ? `/book/${entry.book.id}` : `/book/${record.bookId}`"')
    const note = read('components/ebooks/LinkNote.vue')
    expect(squash(note)).toContain(squash('<BookLink :to="`/book/${shown.bookId}`"'))
    expect(note).toContain(':flight="false"')
    expect(note).not.toContain('<NuxtLink')

    const picker = read('components/together/EntryPicker.vue')
    expect(picker).toContain('bookPathOf(props.book)')
    expect(picker).toContain('@click="openBookPage($event)"')
    expect(picker).toContain('bookDetail.openBook(to, { origin: \'standard\', trigger })')
    expect(picker).toContain('event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0')
    expect(picker.indexOf('event.preventDefault()')).toBeGreaterThan(picker.indexOf('if (!to || !bookDetail'))
    expect(picker).not.toContain('<UiPressLink')

    const notes = read('pages/notes/[book]/index.vue')
    expect(notes).toContain('@click="openBookAt($event)"')
    expect(notes.match(/@click="openBookAt\(\$event\)"/g)?.length).toBe(2)
    expect(notes).toContain("bookDetail.openBook(to, { origin: 'standard', trigger })")
    expect(notes.indexOf('event.preventDefault()')).toBeGreaterThan(notes.indexOf("if (!bookDetail || event.metaKey"))
    // Notes' no-history Back fallback remains a route, never a fresh Book sheet tap.
    expect(notes).toContain("else void navigateTo(`/book/${bookId.value}`)")
    expect(notes).toContain('navigateTo(chapterPath(bookId.value, row))')
    expect(notes).not.toContain('<BookLink')
  })

  it('keeps series/work, buddy, both-read 2D, profile and friend paths on the sheet with no fabricated IDs', () => {
    expect(read('components/friends/BothReadReel.vue')).toContain("import { useBookDetail } from '~/composables/useBookDetail'")
    expect(read('components/friends/BothReadReel.vue')).toContain('const bookDetail = useBookDetail()')
    expect(read('components/friends/BothReadReel.vue')).toContain('bookPathOf(item.book)')
    expect(read('components/friends/BothReadReel.vue')).toContain("bookDetail.openBook(to, { origin: 'standard' })")
    const reel = read('components/friends/BothReadReel.vue')
    expect(reel).not.toContain("origin: 'profile-row'")
    expect(reel).not.toContain("origin: 'member-row'")
    expect(reel).toContain('if (!to) return')
    expect(reel).not.toContain('flightOf(')

    // WorkRow is shared by home NextRow, Series and More: Add/Find remain distinct.
    const work = read('components/author/WorkRow.vue')
    expect(work).toContain('library.openAdd(found.book)')
    expect(work).toContain('function find()')
    expect(work).toContain('search.open()')
    expect(work).toContain('data-testid="`${testid}Want`"')
    expect(work).toContain('data-testid="`${testid}Find`"')
    expect(work).toContain('@press="press"')

    // Potential buddy reads keeps ?with= and passes it through BookLink to the sheet request.
    const buddy = read('components/friends/BuddySuggestions.vue')
    expect(buddy).toContain('to: bookWith(book.id, props.profile.member.id)')
    expect(buddy).toContain(':to="row.to"')
    expect(read('components/book/DetailSheet.vue')).toContain(':with-member="current.withMember ?? null"')

    // Series sheet's WorkRow is now the BookLink; L1's unmount cleanup still owns series replacement.
    expect(read('components/series/Sheet.vue')).toContain('<AuthorWorkRow')
    expect(read('components/series/Sheet.vue')).toContain('onBeforeUnmount')
  })

  it('preserves manual/unverified/privacy gates and public-card flight untouched', () => {
    expect(read('components/friends/MemberBookLink.vue')).toContain('bookPathOf(props.book)')
    const feed = read('components/friends/FeedRow.vue')
    expect(feed.match(/!book\.manual && !book\.unverified/g)?.length).toBe(2)
    const feature = read('components/home/FriendsFeature.vue')
    expect(feature.match(/!book\.manual && !book\.unverified/g)?.length).toBe(2)
    expect(read('components/home/FriendsRow.vue')).toContain('!book.manual && !book.unverified')
    expect(read('components/friends/BothReadCaption.vue')).toContain('props.link ? bookPathOf(props.item.book) : null')
    expect(read('components/friends/WantToReadButton.vue')).toContain('wantState(props.book, library.entryForBook(props.book.id))')
    expect(read('components/friends/WantToReadButton.vue')).toContain('@press="books.prefetch(book.id, book)"')
    expect(read('components/profile/Favourite.vue')).toContain('bookPathOf(linkOf(found.book, props.foreign))')
    expect(read('components/profile/ReadRow.vue')).toContain('linkOf(props.read.book, props.foreign)')
    expect(read('components/profile/MonthBooks.vue')).toContain('linkOf(read.book, foreign)')

    // Public reading card flights stay independent of the signed-in Book sheet.
    const finished = read('components/reading/FinishedList.vue')
    expect(finished).toContain("resolveComponent('UiPressLink')")
    expect(finished).toContain('bookCardPath(token, item.book.id)')
    expect(finished).toContain('v-on="flightOf(')
    expect(finished).not.toContain('BookLink')
    const covers = read('components/reading/CoverRow.vue')
    expect(covers).toContain("const PressLink = resolveComponent('UiPressLink')")
    expect(covers).toContain("const BookLink = resolveComponent('BookLink')")
    expect(covers).toContain('linkTo ? BookLink : PressLink')
    expect(covers).toContain('v-on="linkTo ? {} : flightOf(target(item.book))"')
    expect(covers).toContain('bookCardPath(props.token, book.id)')
    const readingLayout = read('layouts/reading.vue')
    expect(readingLayout).not.toMatch(/BookLink|useBookDetail|DetailSheet|bookSheet/)
  })
})
