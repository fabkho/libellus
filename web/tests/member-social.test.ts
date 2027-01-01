import { describe, expect, it } from 'vitest'
import { createSocial } from '../app/data/social'

// The new social reads (member_profile's new keys, member_follows, member_reading_log) through the repository,
// stack-free with a fake client: request shapes, parsing, null refusals and the old-server defaults.

type RpcAnswer = { data: unknown; error: { message?: string; code?: string } | null; status?: number }

function fakeSocial(handle: (fn: string, args: Record<string, unknown>) => RpcAnswer) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const client = {
    rpc: (fn: string, args: Record<string, unknown> = {}) => {
      calls.push({ fn, args })
      return Promise.resolve(handle(fn, args))
    },
  }
  return { calls, social: createSocial(client as never, { online: () => true }) }
}

const oldSections = {
  reading: true,
  want: true,
  finished: true,
  ratings: true,
  reviews: true,
  abandoned: true,
  year: true,
}

const bookJson = (id = 'b1') => ({
  id,
  title: 'A Book',
  authors: ['Ursula K. Le Guin'],
  published_year: 1969,
  cover_url: null,
  cover_thumbhash: null,
  cover_dominant: null,
  cover_secondary: null,
  cover_key: null,
  cover_widths: null,
  manual: false,
  unverified: false,
})

const profileJson = (over: Record<string, unknown> = {}) => ({
  member: { id: 'ida', name: 'Ida', photo: 'avatars/ida' },
  private: false,
  state: 'none',
  visible: true,
  followsYou: false,
  sections: oldSections,
  since: '2025-03-01',
  counts: { read: 4, reading: 1, want: 3 },
  reading: [{ book: bookJson(), startedOn: '2026-12-01' }],
  want: [{ book: bookJson('w1'), addedOn: '2026-12-01' }],
  finished: [],
  ...over,
})

describe('member_profile with the new keys', () => {
  it('treats an old server\'s answer as progress and follows off, with no follows counts and no reading progress', async () => {
    const { calls, social } = fakeSocial(() => ({ data: profileJson(), error: null, status: 200 }))
    const result = await social.profile('ida')
    expect(calls).toEqual([{ fn: 'member_profile', args: { p_member: 'ida' } }])
    expect(result.error).toBeNull()
    const profile = result.data
    if (!profile || !profile.visible) throw new Error('expected a visible profile')
    expect(profile.sections).toEqual({ ...oldSections, progress: false, follows: false })
    expect(profile.follows).toBeNull()
    expect(profile.reading[0]).toMatchObject({ startedOn: '2026-12-01', progress: null })
    expect(profile.reading[0]?.book).toMatchObject({ id: 'b1', title: 'A Book', authors: ['Ursula K. Le Guin'], manual: false, unverified: false })
    expect(profile.counts).toEqual({ read: 4, reading: 1, want: 3 })
  })

  it('reads the new sections, connection counts and reading progress, keeping nulls present', async () => {
    const { social } = fakeSocial(() => ({
      data: profileJson({
        sections: { ...oldSections, progress: true, follows: true },
        follows: { following: 12, followers: 34 },
        reading: [
          { book: bookJson('b1'), startedOn: '2026-12-01', progress: { page: 126, percent: null, total: 300 } },
          { book: bookJson('b2'), startedOn: null, progress: { page: null, percent: null, total: 200 } },
          { book: bookJson('b3'), startedOn: null, progress: { page: null, percent: 45, total: null } },
        ],
      }),
      error: null,
      status: 200,
    }))
    const profile = (await social.profile('ida')).data
    if (!profile || !profile.visible) throw new Error('expected a visible profile')
    expect(profile.sections).toEqual({ ...oldSections, progress: true, follows: true })
    expect(profile.follows).toEqual({ following: 12, followers: 34 })
    expect(profile.reading.map((entry) => entry.progress)).toEqual([
      { page: 126, percent: null, total: 300 },
      { page: null, percent: null, total: 200 },
      { page: null, percent: 45, total: null },
    ])
  })

  it('keeps the closed private card exactly as before (no new keys)', async () => {
    const { social } = fakeSocial(() => ({
      data: { member: { id: 'ida', name: 'Ida', photo: null }, private: true, state: 'none', visible: false },
      error: null,
      status: 200,
    }))
    const result = await social.profile('ida')
    expect(result.data).toEqual({ member: { id: 'ida', name: 'Ida', photo: null }, private: true, state: 'none', visible: false })
    expect(result.data).not.toHaveProperty('follows')
  })

  it('defaults missing new keys in her own settings sections too', async () => {
    const { social } = fakeSocial(() => ({
      data: { private: false, sections: oldSections, link: 'x'.repeat(22), requests: 0 },
      error: null,
      status: 200,
    }))
    expect((await social.mine()).data?.sections).toEqual({ ...oldSections, progress: false, follows: false })

    const next = fakeSocial(() => ({
      data: { private: false, sections: { ...oldSections, progress: true, follows: true }, link: 'x'.repeat(22), requests: 0 },
      error: null,
      status: 200,
    }))
    expect((await next.social.mine()).data?.sections).toEqual({ ...oldSections, progress: true, follows: true })
  })
})

describe('member_follows', () => {
  const followRow = (over: Record<string, unknown> = {}) => ({
    id: 'm1',
    name: 'M',
    photo: 'avatars/m1',
    at: '2026-12-01T10:00:00+00:00',
    following: true,
    requested: false,
    followsYou: true,
    ...over,
  })

  it('calls the RPC with the list, keyset and clamped limit, and maps rows with every boolean present', async () => {
    const { calls, social } = fakeSocial(() => ({
      data: [followRow(), followRow({ id: 'm2', name: null, photo: null, following: false, requested: true, followsYou: false })],
      error: null,
      status: 200,
    }))
    const result = await social.memberFollows('ida', 'following')
    expect(calls).toEqual([
      {
        fn: 'member_follows',
        args: { p_member: 'ida', p_list: 'following', p_before: null, p_before_id: null, p_limit: 30 },
      },
    ])
    expect(result.data).toEqual([
      {
        id: 'm1',
        name: 'M',
        photo: 'avatars/m1',
        at: '2026-12-01T10:00:00+00:00',
        following: true,
        requested: false,
        followsYou: true,
      },
      {
        id: 'm2',
        name: null,
        photo: null,
        at: '2026-12-01T10:00:00+00:00',
        following: false,
        requested: true,
        followsYou: false,
      },
    ])
  })

  it('passes the before keyset and clamps the limit to 1..50', async () => {
    const { calls, social } = fakeSocial(() => ({ data: [], error: null, status: 200 }))
    await social.memberFollows('ida', 'followers', '2026-12-02T10:00:00Z', 'm9', 99)
    await social.memberFollows('ida', 'followers', null, null, 0)
    expect(calls.map((call) => call.args)).toEqual([
      { p_member: 'ida', p_list: 'followers', p_before: '2026-12-02T10:00:00Z', p_before_id: 'm9', p_limit: 50 },
      { p_member: 'ida', p_list: 'followers', p_before: null, p_before_id: null, p_limit: 1 },
    ])
  })

  it('reads a null answer as null (not for the caller) and maps refusals to codes', async () => {
    const replies: RpcAnswer[] = [
      { data: null, error: null, status: 200 },
      { data: null, error: { message: 'people_list_invalid' }, status: 400 },
      { data: null, error: { message: 'not_signed_in' }, status: 401 },
      { data: null, error: { message: 'Could not find the function' }, status: 404 },
      { data: null, error: { message: 'Failed to fetch' }, status: 0 },
    ]
    const { social } = fakeSocial(() => replies.shift() ?? { data: null, error: null, status: 200 })
    expect(await social.memberFollows('ida', 'following')).toEqual({ data: null, error: null })
    expect(await social.memberFollows('ida', 'following')).toEqual({ data: null, error: 'people_list_invalid' })
    expect(await social.memberFollows('ida', 'following')).toEqual({ data: null, error: 'not_signed_in' })
    expect(await social.memberFollows('ida', 'following')).toEqual({ data: null, error: 'unknown' })
    expect(await social.memberFollows('ida', 'following')).toEqual({ data: null, error: 'offline' })
  })

  it('refuses offline before sending anything', async () => {
    const calls: unknown[] = []
    const social = createSocial({ rpc: (fn: string, args: unknown) => (calls.push([fn, args]), Promise.resolve({ data: [], error: null, status: 200 })) } as never, {
      online: () => false,
    })
    expect(await social.memberFollows('ida', 'following')).toEqual({ data: null, error: 'offline' })
    expect(await social.memberReadingLog('ida')).toEqual({ data: null, error: 'offline' })
    expect(calls).toEqual([])
  })
})

describe('member_reading_log', () => {
  it('calls the RPC with defaults and maps the row shape (including null fields and cover data)', async () => {
    const { calls, social } = fakeSocial(() => ({
      data: [
        {
          day: '2026-12-30',
          book: bookJson(),
          startPage: 100,
          startPercent: null,
          endPage: 124,
          endPercent: null,
          total: 300,
          finished: true,
        },
        {
          day: '2026-12-29',
          book: bookJson('b2'),
          startPage: null,
          startPercent: null,
          endPage: null,
          endPercent: 42,
          total: null,
        },
      ],
      error: null,
      status: 200,
    }))
    const result = await social.memberReadingLog('ida')
    expect(calls).toEqual([{ fn: 'member_reading_log', args: { p_member: 'ida', p_days: 7, p_limit: 60 } }])
    expect(result.data).toEqual([
      {
        day: '2026-12-30',
        book: {
          id: 'b1',
          title: 'A Book',
          authors: ['Ursula K. Le Guin'],
          year: 1969,
          coverUrl: null,
          coverThumbhash: null,
          coverColors: null,
          coverKey: null,
          coverWidths: null,
          manual: false,
          unverified: false,
        },
        startPage: 100,
        startPercent: null,
        endPage: 124,
        endPercent: null,
        total: 300,
        finished: true,
      },
      {
        day: '2026-12-29',
        book: {
          id: 'b2',
          title: 'A Book',
          authors: ['Ursula K. Le Guin'],
          year: 1969,
          coverUrl: null,
          coverThumbhash: null,
          coverColors: null,
          coverKey: null,
          coverWidths: null,
          manual: false,
          unverified: false,
        },
        startPage: null,
        startPercent: null,
        endPage: null,
        endPercent: 42,
        total: null,
        finished: false,
      },
    ])
  })

  it('clamps days to 1..30 and limit to 1..100', async () => {
    const { calls, social } = fakeSocial(() => ({ data: [], error: null, status: 200 }))
    await social.memberReadingLog('ida', 100, 500)
    await social.memberReadingLog('ida', 0, 0)
    expect(calls.map((call) => call.args)).toEqual([
      { p_member: 'ida', p_days: 30, p_limit: 100 },
      { p_member: 'ida', p_days: 1, p_limit: 1 },
    ])
  })

  it('reads a null answer as null and a failed or old-server call as an error', async () => {
    const replies: RpcAnswer[] = [
      { data: null, error: null, status: 200 },
      { data: null, error: { message: 'Could not find the function' }, status: 404 },
    ]
    const { social } = fakeSocial(() => replies.shift() ?? { data: null, error: null, status: 200 })
    expect(await social.memberReadingLog('ida')).toEqual({ data: null, error: null })
    expect(await social.memberReadingLog('ida')).toEqual({ data: null, error: 'unknown' })
  })
})
