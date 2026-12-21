import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Client as PgClient } from 'pg'
import { describe, expect, it } from 'vitest'
import { stack } from './support/stack'

/**
 * The public-accounts migration as an upgrade of an old stack: seeds the state before
 * `20261221010000_public_accounts_by_default.sql` (including already-public accounts with stale
 * follow rows and likes, and a mutual follow whose Friends note becomes visible), then applies the
 * actual migration file in one transaction and rolls it back. Kept out of `supabase test db` because
 * that runner only mounts `supabase/tests` into the database container.
 */
const migration = readFileSync(
  fileURLToPath(new URL('../../supabase/migrations/20261221010000_public_accounts_by_default.sql', import.meta.url)),
  'utf8',
)

type Db = PgClient

async function withTransaction(run: (db: Db) => Promise<void>) {
  const db = new PgClient({ connectionString: stack.dbUrl })
  await db.connect()
  try {
    await db.query('begin')
    try {
      await run(db)
    } catch (error) {
      await db.query('rollback')
      throw error
    }
    await db.query('rollback')
  } finally {
    await db.end()
  }
}

describe('public-accounts upgrade (actual migration file)', () => {
  it('settles only previously private/no-row accounts and preserves already-public rows and likes', async () => {
    await withTransaction(async (db) => {
      const suffix = `${Date.now()}-${randomUUID().slice(0, 8)}`
      const invite = `T-UPG-${suffix}`.slice(0, 32)
      await db.query('insert into public.invite_codes (code, label, max_uses) values ($1, $2, 20)', [invite, 'upgrade test'])

      const member = async (name: string, email: string) => {
        const id = randomUUID()
        await db.query(
          `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                                   email_confirmed_at, created_at, updated_at)
           values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                   $2, $3::jsonb, now(), now(), now())`,
          [id, email, JSON.stringify({ invite_code: invite, name })],
        )
        return id
      }

      const ids: Record<string, string> = {}
      ids.priv = await member('Priv', `priv-${suffix}@upgrade.test`)
      ids.pub = await member('Pub', `pub-${suffix}@upgrade.test`)
      ids.norow = await member('NoRow', `norow-${suffix}@upgrade.test`)
      ids.acc = await member('Acc', `acc-${suffix}@upgrade.test`)
      ids.wait = await member('Wait', `wait-${suffix}@upgrade.test`)
      ids.dec = await member('Dec', `dec-${suffix}@upgrade.test`)
      ids.mut = await member('Mut', `mut-${suffix}@upgrade.test`)
      ids.fan = await member('Fan', `fan-${suffix}@upgrade.test`)
      ids.blk = await member('Blk', `blk-${suffix}@upgrade.test`)
      ids.new = await member('New', `new-${suffix}@upgrade.test`)

      // Old state: priv is private with two sections off and its link; pub is already public with
      // its link; mut is private; norow has no settings row at all.
      await db.query(
        `insert into public.social_settings
           (member_id, private, show_reading, show_want, show_finished, show_ratings, show_reviews, show_abandoned, show_year, follow_token)
         values
           ($1, true,  true, true, true, true, false, true, false, 'AAAAAAAAAAAAAAAAAAAAAA'),
           ($2, false, true, true, true, true, true,  true, true,  'BBBBBBBBBBBBBBBBBBBBBB'),
           ($3, true,  true, true, true, true, true,  true, true,  'CCCCCCCCCCCCCCCCCCCCCC')`,
        [ids.priv, ids.pub, ids.mut],
      )

      // Accepted, waiting and declined follows: to the transitioning private account, to the
      // already-public account (a stale declined row and a waiting row must stay untouched), and a
      // mutual-follow case where mut already follows fan and fan has a request waiting with mut.
      await db.query(
        `insert into public.follows (follower_id, followee_id, requested_at, accepted_at, declined_at)
         values
           ($1, $2, '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', null),
           ($3, $2, '2026-12-01T00:00:00Z', null, null),
           ($4, $2, '2026-12-01T00:00:00Z', null, '2026-12-02T00:00:00Z'),
           ($3, $5, '2026-12-01T00:00:00Z', null, null),
           ($4, $5, '2026-12-01T00:00:00Z', null, '2026-12-02T00:00:00Z'),
           ($6, $7, '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', null),
           ($7, $6, '2026-12-01T00:00:00Z', null, null),
           ($3, $8, '2026-12-01T00:00:00Z', null, null),
           ($4, $8, '2026-12-01T00:00:00Z', null, '2026-12-02T00:00:00Z')`,
        [ids.acc, ids.priv, ids.wait, ids.dec, ids.pub, ids.mut, ids.fan, ids.norow],
      )

      await db.query('insert into public.blocks (blocker_id, blocked_id) values ($1, $2)', [ids.priv, ids.blk])
      await db.query('insert into public.follow_link_views (visitor_id, member_id, viewed_at) values ($1, $2, now())', [ids.new, ids.priv])

      // Reads and likes: dec liked an already-public account's read (must survive) and a
      // transitioning private account's read (settled with the deleted declined follow).
      const addRead = async (owner: string, title: string) => {
        const book = randomUUID()
        const entry = randomUUID()
        const session = randomUUID()
        await db.query(
          `insert into public.books (id, title, authors, source, owner_id) values ($1, $2, array['A'], 'manual', $3)`,
          [book, title, owner],
        )
        await db.query(
          `insert into public.library_entries (id, member_id, book_id, status) values ($1, $2, $3, 'finished')`,
          [entry, owner, book],
        )
        await db.query(
          `insert into public.reading_sessions (id, entry_id, outcome, ended_on) values ($1, $2, 'finished', current_date)`,
          [session, entry],
        )
        return session
      }
      const pubSession = await addRead(ids.pub, 'Already public read')
      const privSession = await addRead(ids.priv, 'Transitioning private read')
      await db.query('insert into public.likes (member_id, session_id) values ($1, $2), ($1, $3)', [ids.dec, pubSession, privSession])

      // Friends notes in both directions: mut's note and fan's note, visible only to mutual friends.
      const noteBook = randomUUID()
      const room = randomUUID()
      const section = randomUUID()
      await db.query(
        `insert into public.books (id, title, authors, source, owner_id) values ($1, 'Note book', array['A'], 'manual', $2)`,
        [noteBook, ids.mut],
      )
      await db.query(
        `insert into public.rooms (id, book_id, kind, work_key) values ($1, $2, 'notes', $3)`,
        [room, noteBook, `b:${noteBook}`],
      )
      await db.query(
        `insert into public.room_sections (id, room_id, kind, position) values ($1, $2, 'part', 1)`,
        [section, room],
      )
      const noteBy = async (author: string, body: string) => {
        const id = randomUUID()
        await db.query(
          `insert into public.room_messages (id, room_id, section_id, author_id, client_id, body, visibility)
           values ($1, $2, $3, $4, $5, $6, 'friends')`,
          [id, room, section, author, randomUUID(), body],
        )
        return id
      }
      const mutNote = await noteBy(ids.mut, 'A note for friends from mut')
      const fanNote = await noteBy(ids.fan, 'A note for friends from fan')

      const canSee = async (viewer: string, note: string) =>
        (await db.query('select private.can_see_note($1, $2) as ok', [viewer, note])).rows[0].ok
      expect(await canSee(ids.fan, mutNote)).toBe(false)
      expect(await canSee(ids.mut, fanNote)).toBe(false)

      await db.query(migration)

      const row = async (id: string) => (await db.query('select * from public.social_settings where member_id = $1', [id])).rows[0]
      const privRow = await row(ids.priv)
      expect(privRow).toMatchObject({
        private: false,
        show_reading: true,
        show_want: true,
        show_finished: true,
        show_ratings: true,
        show_reviews: false,
        show_abandoned: true,
        show_year: false,
        follow_token: 'AAAAAAAAAAAAAAAAAAAAAA',
      })
      expect(await row(ids.pub)).toMatchObject({ private: false, follow_token: 'BBBBBBBBBBBBBBBBBBBBBB' })

      const noRow = (await db.query(
        `select (s).private, (s).show_reading, (s).show_want, (s).show_finished, (s).show_ratings,
                (s).show_reviews, (s).show_abandoned, (s).show_year, (s).follow_token
           from (select private.social_of($1) as s) t`,
        [ids.norow],
      )).rows[0]
      expect(noRow).toMatchObject({
        private: false,
        show_reading: true,
        show_want: true,
        show_finished: true,
        show_ratings: true,
        show_reviews: true,
        show_abandoned: true,
        show_year: true,
        follow_token: null,
      })
      const columnDefault = (await db.query(
        `select column_default from information_schema.columns
          where table_schema = 'public' and table_name = 'social_settings' and column_name = 'private'`,
      )).rows[0].column_default
      expect(columnDefault).toBe('false')

      const follow = async (follower: string, followee: string) =>
        (await db.query('select * from public.follows where follower_id = $1 and followee_id = $2', [follower, followee])).rows[0]
      const waitingToPriv = await follow(ids.wait, ids.priv)
      expect(waitingToPriv.accepted_at).not.toBeNull()
      expect(waitingToPriv.declined_at).toBeNull()
      expect(await follow(ids.dec, ids.priv)).toBeUndefined()
      expect((await follow(ids.wait, ids.norow)).accepted_at).not.toBeNull()
      expect(await follow(ids.dec, ids.norow)).toBeUndefined()
      const accepted = await follow(ids.acc, ids.priv)
      expect(accepted.accepted_at.toISOString()).toBe('2026-11-02T00:00:00.000Z')

      const waitingToPub = await follow(ids.wait, ids.pub)
      expect(waitingToPub.accepted_at).toBeNull()
      expect(waitingToPub.declined_at).toBeNull()
      const staleDeclinedToPub = await follow(ids.dec, ids.pub)
      expect(staleDeclinedToPub.declined_at).not.toBeNull()
      expect(staleDeclinedToPub.accepted_at).toBeNull()
      expect((await follow(ids.mut, ids.fan)).accepted_at).not.toBeNull()
      expect((await follow(ids.fan, ids.mut)).accepted_at).not.toBeNull()
      expect((await db.query('select private.mutual_friends($1, $2) as ok', [ids.fan, ids.mut])).rows[0].ok).toBe(true)
      expect(await canSee(ids.fan, mutNote)).toBe(true)
      expect(await canSee(ids.mut, fanNote)).toBe(true)

      const likes = (await db.query('select session_id from public.likes where member_id = $1', [ids.dec])).rows.map((r) => r.session_id)
      expect(likes).toContain(pubSession)
      expect(likes).not.toContain(privSession)

      expect((await db.query('select 1 from public.blocks where blocker_id = $1 and blocked_id = $2', [ids.priv, ids.blk])).rowCount).toBe(1)
      expect((await db.query('select 1 from public.follow_link_views where visitor_id = $1 and member_id = $2', [ids.new, ids.priv])).rowCount).toBe(1)

      const reachable = async (caller: string, owner: string) =>
        (await db.query('select private.reachable($1, $2) as ok', [caller, owner])).rows[0].ok
      expect(await reachable(ids.new, ids.norow)).toBe(true)
      expect(await reachable(ids.new, ids.priv)).toBe(true)
      expect(await reachable(ids.blk, ids.priv)).toBe(false)
    })
  })
})
