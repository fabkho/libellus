import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { BookSnapshot } from '@/data/books'
import { createLibrary } from '@/data/library'
import { createSocial, followLink } from '@/data/social'
import { isoDay } from '@/utils/dates'
import { signUpMember } from './support/member'
import { runTitle, TEST_PUBLISHER, uniqueAppleId } from './support/stack'

/**
 * Following (social v1, W1), through the repository against the social stack, with real members: her
 * settings, a follow link and what it shows, asking, answering, a public account, her people, blocking,
 * the database's refusals as codes, and offline. The rules themselves are the database's
 * (supabase/tests/social_*_test.sql).
 */

function book(title: string): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Ursula K. Le Guin'],
    isbn13: null,
    isbn10: null,
    pageCount: 250,
    year: 1969,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: null,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Publication/v4/11/22/33/1/600x900bb.jpg',
    coverThumbhash: null,
    coverColors: { dominant: '#112233', secondary: '#445566' },
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

async function twoMembers() {
  const ada = await signUpMember()
  const ben = await signUpMember()
  return {
    ada,
    ben,
    adaSocial: createSocial(ada.client, { online: () => true }),
    benSocial: createSocial(ben.client, { online: () => true }),
  }
}

const ALL_ON = {
  reading: true,
  want: true,
  finished: true,
  ratings: true,
  reviews: true,
  abandoned: true,
  year: true,
  progress: true,
  follows: true,
}

describe('her social settings', () => {
  it('start public with every section on and a 22-character link, which followLink turns into an address', async () => {
    const { adaSocial } = await twoMembers()
    const mine = must((await adaSocial.mine()).data)
    expect(mine).toEqual({ private: false, sections: ALL_ON, link: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), requests: 0 })
    expect(followLink('https://libellus.app', mine.link)).toBe(`https://libellus.app/f/${mine.link}`)
    expect(must((await adaSocial.mine()).data).link).toBe(mine.link)
  })

  it('switch private and sections, and a renewed link replaces the old one', async () => {
    const { adaSocial, benSocial } = await twoMembers()
    expect((await adaSocial.setPrivate(true)).error).toBeNull()
    const first = must((await adaSocial.mine()).data)

    const sections = must((await adaSocial.setSections({ reviews: false, year: false })).data)
    expect(sections.sections).toEqual({ ...ALL_ON, reviews: false, year: false })
    expect(sections.private).toBe(true)

    expect(must((await adaSocial.setPrivate(false)).data).private).toBe(false)
    expect(must((await adaSocial.mine()).data).sections.reviews).toBe(false)

    const renewed = must((await adaSocial.renewLink()).data)
    expect(renewed.link).not.toBe(first.link)
    expect((await benSocial.target(first.link)).data).toBeNull()
    expect((await benSocial.target(renewed.link)).data).not.toBeNull()

    expect((await adaSocial.setSections({ nope: true } as never)).error).toBe('social_sections_invalid')
  })

  it('a partial old-style section update leaves progress and follows as they were', async () => {
    const { ada, adaSocial } = await twoMembers()
    const muted = must((await adaSocial.setSections({ progress: false, follows: false } as never)).data)
    expect(muted.sections).toEqual({ ...ALL_ON, progress: false, follows: false })

    const partial = must((await adaSocial.setSections({ reviews: false })).data)
    expect(partial.sections).toEqual({ ...ALL_ON, reviews: false, progress: false, follows: false })

    expect((await ada.client.rpc('set_social_sections', { p_sections: { want: false } })).error).toBeNull()
    const mine = must((await adaSocial.mine()).data)
    expect(mine.sections).toEqual({ ...ALL_ON, reviews: false, want: false, progress: false, follows: false })
  })
})

describe('following', () => {
  it('goes from her link to a request, her answer, and her profile with the finished Book', async () => {
    const { ada, ben, adaSocial, benSocial } = await twoMembers()
    expect((await adaSocial.setPrivate(true)).error).toBeNull()
    const finished = must((
      await createLibrary(ada.client).addToLibrary(book('Finished Well'), { status: 'finished', startedOn: isoDay(), endedOn: isoDay(), rating: 18 })
    ).data)
    const link = must((await adaSocial.mine()).data).link

    const target = must((await benSocial.target(link)).data)
    expect(target.state).toBe('none')
    expect(target.private).toBe(true)
    expect(target.member.id).toBe(ada.id)
    expect(JSON.stringify(target)).not.toContain(ada.email)

    expect((await benSocial.follow(ada.id)).data).toBe('requested')
    expect(must((await benSocial.target(link)).data).state).toBe('requested')
    expect(must((await benSocial.people()).data).requested.map((c) => c.id)).toEqual([ada.id])
    expect((await benSocial.profile(ada.id)).data).toMatchObject({ visible: false, state: 'requested' })
    expect(must((await adaSocial.mine()).data).requests).toBe(1)

    const people = must((await adaSocial.people()).data)
    expect(people.requests).toHaveLength(1)
    expect(people.requests[0]).toMatchObject({ id: ben.id, askedAt: expect.any(String) })
    expect(Number.isNaN(Date.parse(people.requests[0].askedAt))).toBe(false)

    expect((await adaSocial.answer(ben.id, true)).error).toBeNull()
    expect(must((await adaSocial.people()).data).requests).toEqual([])
    expect(must((await adaSocial.people()).data).followers).toEqual([expect.objectContaining({ id: ben.id, followsBack: false })])
    expect(must((await benSocial.people()).data).following.map((c) => c.id)).toEqual([ada.id])

    const profile = must((await benSocial.profile(ada.id)).data)
    expect(profile.visible).toBe(true)
    if (!profile.visible) throw new Error('unreachable')
    expect(profile.state).toBe('following')
    expect(profile.sections).toEqual(ALL_ON)
    expect(profile.counts.read).toBe(1)
    expect(profile.finished).toHaveLength(1)
    expect(profile.finished[0]).toMatchObject({ rating: 18, review: null })
    expect(profile.finished[0].book).toMatchObject({
      id: finished.book.id,
      title: finished.book.title,
      authors: ['Ursula K. Le Guin'],
      year: 1969,
      manual: false,
    })
  })

  it('follows a public member at once, and withdraws, unfollows and removes', async () => {
    const { ada, ben, adaSocial, benSocial } = await twoMembers()
    await adaSocial.setPrivate(false)
    expect((await benSocial.follow(ada.id)).data).toBe('following')
    expect((await benSocial.profile(ada.id)).data).toMatchObject({ visible: true, state: 'following', private: false })
    expect(must((await adaSocial.people()).data).followers.map((c) => c.id)).toEqual([ben.id])

    expect((await adaSocial.removeFollower(ben.id)).error).toBeNull()
    expect(must((await adaSocial.people()).data).followers).toEqual([])

    expect((await benSocial.follow(ada.id)).data).toBe('following')
    expect((await benSocial.unfollow(ada.id)).error).toBeNull()
    expect(must((await benSocial.people()).data).following).toEqual([])

    await adaSocial.setPrivate(true)
    expect((await benSocial.follow(ada.id)).error).toBe('not_found')
    expect((await benSocial.target(must((await adaSocial.mine()).data).link)).data).not.toBeNull()
    expect((await benSocial.follow(ada.id)).data).toBe('requested')
    expect((await benSocial.withdraw(ada.id)).error).toBeNull()
    expect(must((await adaSocial.people()).data).requests).toEqual([])
  })

  it("lists her whole Want to read for a follower, and a stranger's profile is null", async () => {
    const { ada, adaSocial, benSocial } = await twoMembers()
    const library = createLibrary(ada.client)
    const first = must((await library.addToLibrary(book('Wanted First'))).data)
    const second = must((await library.addToLibrary(book('Wanted Second'))).data)
    await adaSocial.setPrivate(false)
    await benSocial.follow(ada.id)

    const want = must((await benSocial.want(ada.id)).data)
    expect(want.map((w) => w.book.id).sort()).toEqual([first.book.id, second.book.id].sort())
    expect(want[0].addedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    await adaSocial.setSections({ want: false })
    expect((await benSocial.want(ada.id)).data).toBeNull()

    const stranger = createSocial((await signUpMember()).client, { online: () => true })
    await adaSocial.setPrivate(true)
    expect((await stranger.profile(ada.id)).data).toBeNull()
    expect((await stranger.want(ada.id)).data).toBeNull()
  })
})

describe('progress and follow graph reads', () => {
  it("a public member's profile carries progress and follow counts from real rows, each behind its switch", async () => {
    const { ada, ben, adaSocial, benSocial } = await twoMembers()
    const today = isoDay()
    const library = createLibrary(ada.client)
    const added = must((await library.addToLibrary(book('Progress Shown'), { status: 'reading', startedOn: today })).data)
    expect((await library.updateProgress(added.id, { page: 124 }, undefined, today)).error).toBeNull()
    expect((await benSocial.follow(ada.id)).data).toBe('following')
    expect((await adaSocial.follow(ben.id)).data).toBe('following')

    const profile = must((await benSocial.profile(ada.id)).data)
    expect(profile.visible).toBe(true)
    if (!profile.visible) throw new Error('unreachable')
    expect(profile.sections).toEqual(ALL_ON)
    expect(profile.follows).toEqual({ following: 1, followers: 1 })
    expect(profile.reading).toHaveLength(1)
    expect(profile.reading[0]?.book.id).toBe(added.book.id)
    expect(profile.reading[0]?.startedOn).toBe(today)
    expect(profile.reading[0]?.progress).toEqual({ page: 124, percent: null, total: 250 })

    expect((await adaSocial.setSections({ progress: false })).error).toBeNull()
    const hidden = must((await benSocial.profile(ada.id)).data)
    if (!hidden.visible) throw new Error('unreachable')
    expect(hidden.reading[0]?.progress).toBeNull()
    expect(hidden.follows).toEqual({ following: 1, followers: 1 })

    expect((await adaSocial.setSections({ follows: false })).error).toBeNull()
    const closed = must((await benSocial.profile(ada.id)).data)
    if (!closed.visible) throw new Error('unreachable')
    expect(closed.follows).toBeNull()
  })

  it('reads a member reading log through member_reading_log and hides it with the progress switch', async () => {
    const { ada, adaSocial, benSocial } = await twoMembers()
    const today = isoDay()
    const library = createLibrary(ada.client)
    const added = must((await library.addToLibrary(book('Log Page'), { status: 'reading', startedOn: today })).data)
    expect((await library.updateProgress(added.id, { page: 124 }, undefined, today)).error).toBeNull()

    const log = must((await benSocial.memberReadingLog(ada.id)).data)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({
      day: today,
      startPage: null,
      endPage: 124,
      total: 250,
      book: { id: added.book.id, title: added.book.title, manual: false },
    })

    expect((await adaSocial.setSections({ progress: false })).error).toBeNull()
    expect(await benSocial.memberReadingLog(ada.id)).toEqual({ data: null, error: null })
  })

  it('reads a member follow graph through member_follows with flags and keyset, and hides it with the follows switch', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    const cy = await signUpMember()
    const adaSocial = createSocial(ada.client, { online: () => true })
    const benSocial = createSocial(ben.client, { online: () => true })
    const cySocial = createSocial(cy.client, { online: () => true })
    expect((await benSocial.follow(ada.id)).data).toBe('following')
    expect((await adaSocial.follow(ben.id)).data).toBe('following')
    expect((await cySocial.follow(ben.id)).data).toBe('following')
    expect((await benSocial.follow(cy.id)).data).toBe('following')

    const following = must((await cySocial.memberFollows(ada.id, 'following')).data)
    expect(following).toEqual([
      expect.objectContaining({ id: ben.id, following: true, requested: false, followsYou: true }),
    ])
    expect(Number.isNaN(Date.parse(must(following[0]).at))).toBe(false)

    const followers = must((await cySocial.memberFollows(ada.id, 'followers')).data)
    expect(followers).toEqual([
      expect.objectContaining({ id: ben.id, following: true, requested: false, followsYou: true }),
    ])

    expect(await cySocial.memberFollows(ada.id, 'following', must(following[0]).at, ben.id)).toEqual({ data: [], error: null })

    expect((await adaSocial.setSections({ follows: false })).error).toBeNull()
    expect(await cySocial.memberFollows(ada.id, 'following')).toEqual({ data: null, error: null })
  })
})

describe('her people in pages', () => {
  it('lists the newest follow first with its time, who follows whom, and the next page after a row', async () => {
    const { ada, ben, adaSocial, benSocial } = await twoMembers()
    await adaSocial.setPrivate(false)
    expect((await benSocial.follow(ada.id)).data).toBe('following')
    expect((await benSocial.setPrivate(true)).error).toBeNull()
    expect((await adaSocial.follow(ben.id)).data).toBe('requested')

    const people = must((await adaSocial.people()).data)
    expect(people.followers).toEqual([expect.objectContaining({ id: ben.id, followsBack: false, at: expect.any(String) })])
    expect(Number.isNaN(Date.parse(must(people.followers[0]).at))).toBe(false)
    const mine = must((await benSocial.people()).data)
    expect(mine.following).toEqual([expect.objectContaining({ id: ada.id, followsYou: false })])
    expect(mine.followingIds).toEqual([ada.id])

    expect(await adaSocial.peoplePage('followers', { at: must(people.followers[0]).at, id: ben.id })).toEqual({ data: [], error: null })
    expect(must((await adaSocial.peoplePage('followers', { at: '2000-01-01T00:00:00Z', id: ben.id })).data).map((c) => c.id)).toEqual([])
    expect(must((await adaSocial.peoplePage('followers', { at: '2999-01-01T00:00:00Z', id: ben.id })).data).map((c) => c.id)).toEqual([ben.id])
  })

  it('refuses a list that is not Following or Followers, and a page offline', async () => {
    const { ada, adaSocial } = await twoMembers()
    expect((await ada.client.rpc('my_people_page', { p_list: 'requests' })).error).toMatchObject({ message: 'people_list_invalid' })
    const offline = createSocial(ada.client, { online: () => false })
    expect(await offline.peoplePage('followers', { at: '2999-01-01T00:00:00Z', id: ada.id })).toEqual({ data: null, error: 'offline' })
    expect(must((await adaSocial.people()).data).followers).toEqual([])
  })
})

describe('blocking', () => {
  it('lists the blocked member, and her link answers null for him', async () => {
    const { ada, ben, adaSocial, benSocial } = await twoMembers()
    expect((await adaSocial.setPrivate(true)).error).toBeNull()
    const link = must((await adaSocial.mine()).data).link
    expect((await benSocial.target(link)).data).not.toBeNull()
    expect((await benSocial.follow(ada.id)).data).toBe('requested')

    expect((await adaSocial.block(ben.id)).error).toBeNull()
    expect(must((await adaSocial.blocked()).data).map((c) => c.id)).toEqual([ben.id])
    expect((await benSocial.target(link)).data).toBeNull()
    expect((await benSocial.follow(ada.id)).error).toBe('not_found')
    expect(must((await adaSocial.people()).data).requests).toEqual([])
    expect(must((await benSocial.people()).data).requested).toEqual([])

    expect((await adaSocial.unblock(ben.id)).error).toBeNull()
    expect((await adaSocial.blocked()).data).toEqual([])
    expect((await benSocial.target(link)).data).not.toBeNull()
  })
})

describe('refusals', () => {
  it('map to their codes: follow_self, and not_found for an unknown id or an id that is no id', async () => {
    const { ada, adaSocial } = await twoMembers()
    expect((await adaSocial.follow(ada.id)).error).toBe('follow_self')
    expect((await adaSocial.block(ada.id)).error).toBe('follow_self')
    expect((await adaSocial.follow(randomUUID())).error).toBe('not_found')
    expect((await adaSocial.answer(randomUUID(), true)).error).toBe('not_found')
    expect((await adaSocial.follow('not-a-uuid')).error).toBe('not_found')
    expect((await adaSocial.target('short')).data).toBeNull()
  })

  // The database raises named refusals with PostgREST's own statuses (errcode PT404, PT429), not as a 500; the
  // body keeps the message, which is what `mapSocialError` reads.
  it('come with their HTTP status: not_found a 404, entry_not_found a 404, rate_limited a 429', async () => {
    const { ada, ben, adaSocial, benSocial } = await twoMembers()
    expect((await benSocial.setPrivate(true)).error).toBeNull()

    const unknown = await ada.client.rpc('follow', { p_member: randomUUID() })
    expect(unknown.status).toBe(404)
    expect(unknown.error).toMatchObject({ message: 'not_found', code: 'PT404' })
    expect((await ada.client.rpc('answer_request', { p_member: randomUUID(), p_accept: true })).status).toBe(404)
    expect((await ada.client.rpc('block', { p_member: randomUUID() })).status).toBe(404)

    const hidden = await ada.client.rpc('set_entry_hidden', { p_entry: randomUUID(), p_hidden: true })
    expect(hidden.status).toBe(404)
    expect(hidden.error).toMatchObject({ message: 'entry_not_found', code: 'PT404' })

    // Thirty follow calls an hour: a private member asked again and again is the cheapest way to count them.
    await adaSocial.target(must((await benSocial.mine()).data).link)
    for (let call = 0; call < 30; call++) expect((await adaSocial.follow(ben.id)).error).toBeNull()
    const limited = await ada.client.rpc('follow', { p_member: ben.id })
    expect(limited.status).toBe(429)
    expect(limited.error).toMatchObject({ message: 'rate_limited', code: 'PT429' })
    expect((await adaSocial.follow(ben.id)).error).toBe('rate_limited')
  })

  it('are read by their message whatever the status says, and a call that got no answer stays offline', async () => {
    const answers = (status: number, code: string, message: string) => ({
      rpc: async () => (status === 0 ? { data: null, error: { message: 'TypeError: Failed to fetch' }, status } : { data: null, error: { message, code }, status }),
    })
    const refusal = (client: ReturnType<typeof answers>) => createSocial(client as never, { online: () => true }).follow(randomUUID())
    expect(await refusal(answers(404, 'PT404', 'not_found'))).toEqual({ data: null, error: 'not_found' })
    expect(await refusal(answers(404, 'PT404', 'entry_not_found'))).toEqual({ data: null, error: 'entry_not_found' })
    expect(await refusal(answers(429, 'PT429', 'rate_limited'))).toEqual({ data: null, error: 'rate_limited' })
    expect(await refusal(answers(429, 'PT429', 'follow_limit'))).toEqual({ data: null, error: 'follow_limit' })
    // A 404 or 429 that is not one of ours (a proxy's) is unknown, never mistaken for a refusal.
    expect(await refusal(answers(404, 'PGRST202', 'Could not find the function'))).toEqual({ data: null, error: 'unknown' })
    expect(await refusal(answers(429, '', 'Too Many Requests'))).toEqual({ data: null, error: 'unknown' })
    expect(await refusal(answers(0, '', ''))).toEqual({ data: null, error: 'offline' })
  })

  it('a request that throws (a navigation cancelled it, as WebKit\u2019s fetch does) is offline, never a rejection', async () => {
    const cancelled = {
      rpc: () => Promise.reject(new TypeError('Fetch API cannot load http://127.0.0.1:55621/rest/v1/rpc/my_people due to access control checks.')),
    }
    const social = createSocial(cancelled as never, { online: () => true })
    expect(await social.people()).toEqual({ data: null, error: 'offline' })
    expect(await social.circleReading(['a'])).toEqual({ data: null, error: 'offline' })
  })
})

describe('offline', () => {
  it('refuses a write and a read with offline, and nothing reaches the database', async () => {
    const { ada } = await twoMembers()
    const rpc = vi.spyOn(ada.client, 'rpc')
    const from = vi.spyOn(ada.client, 'from')
    const social = createSocial(ada.client, { online: () => false })

    expect(await social.follow(randomUUID())).toEqual({ data: null, error: 'offline' })
    expect(await social.setPrivate(false)).toEqual({ data: null, error: 'offline' })
    expect(await social.people()).toEqual({ data: null, error: 'offline' })
    expect(await social.profile(randomUUID())).toEqual({ data: null, error: 'offline' })
    expect(await social.target('x'.repeat(22))).toEqual({ data: null, error: 'offline' })
    expect(rpc).not.toHaveBeenCalled()
    expect(from).not.toHaveBeenCalled()

    expect((await createSocial(ada.client, { online: () => true }).mine()).error).toBeNull()
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('reads a call that got no answer (status 0) as offline, not unknown; a refusal stays its code', async () => {
    const noAnswer = { rpc: async () => ({ data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }) }
    const social = createSocial(noAnswer as never, { online: () => true })
    expect(await social.follow(randomUUID())).toEqual({ data: null, error: 'offline' })
    expect(await social.setPrivate(false)).toEqual({ data: null, error: 'offline' })
    expect(await social.people()).toEqual({ data: null, error: 'offline' })

    const refused = { rpc: async () => ({ data: null, error: { message: 'follow_self', code: 'P0001' }, status: 400 }) }
    expect(await createSocial(refused as never, { online: () => true }).follow(randomUUID())).toEqual({ data: null, error: 'follow_self' })
  })
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
