import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client } from 'pg'
import { describe, expect, it } from 'vitest'
import { stack } from './support/stack'

/**
 * Seeded upgrade check for 20261221010000_public_accounts_by_default.sql:
 * private, no-row and already-public accounts, follow settlement and preserved sharing data.
 * The migration is applied inside a transaction that rolls back afterwards.
 */

const RAW_MIGRATION = readFileSync(
  new URL('../../supabase/migrations/20261221010000_public_accounts_by_default.sql', import.meta.url),
  'utf8',
)

/**
 * The replay runs on the current schema, where private.social_of already has the later
 * show_progress/show_follows columns. Re-applying the migration's older 11-column body would
 * replace it with a row constructor that cannot cast to the 13-column type. Keep the
 * migration's data/default/backfill/settlement/reachable SQL and drop only that superseded
 * function (applied migrations are never re-run in production).
 */
function replayableMigration(sql: string): string {
  const start = sql.indexOf('create or replace function private.social_of(')
  if (start === -1) throw new Error('expected private.social_of in 20261221010000_public_accounts_by_default.sql')
  const end = sql.indexOf('$$;', start)
  if (end === -1) throw new Error('expected end of private.social_of in 20261221010000_public_accounts_by_default.sql')
  return sql.slice(0, start) + '-- private.social_of omitted: current schema keeps the later 13-column version.\n' + sql.slice(end + 3)
}

const MIGRATION = replayableMigration(RAW_MIGRATION)

describe('the public-accounts-by-default migration on existing data', () => {
  it('makes private and no-row accounts public, settles their follows only, and preserves sharing data', async () => {
    const db = new Client({ connectionString: stack.dbUrl })
    await db.connect()
    const query = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
      (await db.query(text, params)).rows[0] as T
    const count = async (text: string, params: unknown[] = []) =>
      (await query<{ n: number }>(text, params)).n

    try {
      await db.query('begin')
      try {
        const tag = randomUUID().slice(0, 8)
        const invite = `TPUBDEF-${tag}`.toUpperCase()
        await db.query(
          `insert into public.invite_codes (code, label, max_uses)
           values ($1, 'vitest public default upgrade', 30)`,
          [invite],
        )

        const names = [
          'priv', 'norow', 'pub', 'accepted', 'priv_wait', 'priv_decl',
          'norow_wait', 'norow_decl', 'pub_wait', 'pub_decl', 'fresh',
        ] as const
        const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<(typeof names)[number], string>
        for (const name of names) {
          await db.query(
            `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data,
                                     email_confirmed_at, created_at, updated_at)
             values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                     $2, jsonb_build_object('invite_code', $3::text), now(), now(), now())`,
            [ids[name], `pubdef-${tag}-${name}@libellus.test`, invite],
          )
        }

        // The old schema defaulted private to true.
        await db.query('alter table public.social_settings alter column private set default true')
        await db.query(
          `insert into public.social_settings
             (member_id, private, show_reading, show_want, show_finished, show_ratings,
              show_reviews, show_abandoned, show_year, follow_token)
           values ($1, true, true, false, true, false, false, true, false, $2),
                  ($3, false, true, true, true, true, true, true, true, $4)`,
          [ids.priv, 'P'.repeat(22), ids.pub, 'B'.repeat(22)],
        )

        const follows: [string, string, string, string | null, string | null][] = [
          [ids.accepted, ids.priv, '2025-12-01T00:00:00Z', '2026-01-01T00:00:00Z', null],
          [ids.priv_wait, ids.priv, '2026-02-01T00:00:00Z', null, null],
          [ids.priv_decl, ids.priv, '2026-02-02T00:00:00Z', null, '2026-02-03T00:00:00Z'],
          [ids.norow_wait, ids.norow, '2026-02-04T00:00:00Z', null, null],
          [ids.norow_decl, ids.norow, '2026-02-05T00:00:00Z', null, '2026-02-06T00:00:00Z'],
          [ids.pub_wait, ids.pub, '2026-02-07T00:00:00Z', null, null],
          [ids.pub_decl, ids.pub, '2026-02-08T00:00:00Z', null, '2026-02-09T00:00:00Z'],
        ]
        for (const [follower, followee, requested, accepted, declined] of follows) {
          await db.query(
            `insert into public.follows (follower_id, followee_id, requested_at, accepted_at, declined_at)
             values ($1, $2, $3, $4, $5)`,
            [follower, followee, requested, accepted, declined],
          )
        }

        // Sharing data the migration must not touch.
        await db.query('insert into public.blocks (blocker_id, blocked_id) values ($1, $2)', [ids.priv, ids.pub_wait])
        await db.query('insert into public.follow_link_views (visitor_id, member_id) values ($1, $2)', [ids.pub_wait, ids.priv])

        const book = randomUUID()
        const entry = randomUUID()
        await db.query(
          `insert into public.books (id, title, authors, source, apple_id)
           values ($1, 'Seed Book', array['Seed Author'], 'apple', $2)`,
          [book, `99${randomUUID().replace(/\D/g, '').padEnd(15, '0').slice(0, 15)}`],
        )
        await db.query(
          `insert into public.library_entries (id, member_id, book_id, hidden)
           values ($1, $2, $3, true)`,
          [entry, ids.priv, book],
        )
        const room = randomUUID()
        const section = randomUUID()
        const end = randomUUID()
        const message = randomUUID()
        await db.query(
          `insert into public.rooms (id, kind, work_key, book_id)
           values ($1, 'notes', $2, $3)`,
          [room, `w:${randomUUID()}`, book],
        )
        await db.query(
          `insert into public.room_sections (id, room_id, position, kind)
           values ($1, $3, 1, 'part'), ($2, $3, 2, 'end')`,
          [section, end, room],
        )
        await db.query(
          `insert into public.room_messages (id, room_id, section_id, author_id, client_id, body, visibility)
           values ($1, $2, $3, $4, $5, 'seed note', 'public')`,
          [message, room, section, ids.priv, randomUUID()],
        )
        await db.query(
          'insert into public.room_reactions (message_id, member_id, emoji) values ($1, $2, $3)',
          [message, ids.priv, '❤️'],
        )

        await db.query(MIGRATION)

        // Private account becomes public; its switches and token stay.
        expect(await query(
          `select private, show_reading, show_want, show_finished, show_ratings,
                  show_reviews, show_abandoned, show_year, follow_token, show_progress, show_follows
             from public.social_settings where member_id = $1`,
          [ids.priv],
        )).toEqual({
          private: false, show_reading: true, show_want: false, show_finished: true,
          show_ratings: false, show_reviews: false, show_abandoned: true, show_year: false,
          follow_token: 'P'.repeat(22), show_progress: true, show_follows: true,
        })

        // No-row account stays rowless and counts as public with all sections on and no link.
        expect(await count('select count(*)::int as n from public.social_settings where member_id = $1', [ids.norow])).toBe(0)
        const noRow = await query<{ row: Record<string, unknown> }>(
          'select row_to_json(s) as row from private.social_of($1) s', [ids.norow],
        )
        expect(noRow.row).toMatchObject({
          private: false,
          show_reading: true, show_want: true, show_finished: true, show_ratings: true,
          show_reviews: true, show_abandoned: true, show_year: true, show_progress: true, show_follows: true, follow_token: null,
        })

        // Already-public account keeps its settings.
        expect(await query(
          'select private, follow_token from public.social_settings where member_id = $1', [ids.pub],
        )).toEqual({ private: false, follow_token: 'B'.repeat(22) })

        const follow = (follower: string, followee: string) =>
          query<{ accepted_at: Date | null; declined_at: Date | null }>(
            `select accepted_at, declined_at from public.follows
              where follower_id = $1 and followee_id = $2`,
            [follower, followee],
          )

        // Follows settle only for accounts that were private or had no row before the backfill.
        expect(await follow(ids.priv_wait, ids.priv)).toEqual({ accepted_at: expect.any(Date), declined_at: null })
        expect(await count(
          'select count(*)::int as n from public.follows where follower_id = $1 and followee_id = $2',
          [ids.priv_decl, ids.priv],
        )).toBe(0)
        expect(await follow(ids.accepted, ids.priv)).toEqual({ accepted_at: new Date('2026-01-01T00:00:00Z'), declined_at: null })
        expect(await follow(ids.norow_wait, ids.norow)).toEqual({ accepted_at: expect.any(Date), declined_at: null })
        expect(await count(
          'select count(*)::int as n from public.follows where follower_id = $1 and followee_id = $2',
          [ids.norow_decl, ids.norow],
        )).toBe(0)
        expect(await follow(ids.pub_wait, ids.pub)).toEqual({ accepted_at: null, declined_at: null })
        expect(await follow(ids.pub_decl, ids.pub)).toEqual({ accepted_at: null, declined_at: expect.any(Date) })

        // Sharing data unrelated to the backfill is preserved.
        expect(await count(
          'select count(*)::int as n from public.blocks where blocker_id = $1 and blocked_id = $2',
          [ids.priv, ids.pub_wait],
        )).toBe(1)
        expect(await count(
          'select count(*)::int as n from public.follow_link_views where visitor_id = $1 and member_id = $2',
          [ids.pub_wait, ids.priv],
        )).toBe(1)
        expect(await query('select hidden from public.library_entries where id = $1', [entry])).toEqual({ hidden: true })
        expect(await count(
          'select count(*)::int as n from public.room_reactions where message_id = $1 and member_id = $2',
          [message, ids.priv],
        )).toBe(1)

        // New rows default public with every section on.
        await db.query(
          'insert into public.social_settings (member_id, follow_token) values ($1, $2)',
          [ids.fresh, 'F'.repeat(22)],
        )
        expect(await query(
          `select private, show_reading, show_want, show_finished, show_ratings,
                  show_reviews, show_abandoned, show_year, show_progress, show_follows
             from public.social_settings where member_id = $1`,
          [ids.fresh],
        )).toEqual({
          private: false, show_reading: true, show_want: true, show_finished: true,
          show_ratings: true, show_reviews: true, show_abandoned: true, show_year: true,
          show_progress: true, show_follows: true,
        })

        // The auth.users existence check keeps unknown UUIDs unreachable.
        expect(await query('select private.reachable($1, $2) as r', [ids.priv, ids.norow])).toEqual({ r: true })
        expect(await query('select private.reachable($1, $2) as r', [ids.priv, randomUUID()])).toEqual({ r: false })
      } finally {
        await db.query('rollback')
      }
    } finally {
      await db.end()
    }
  })
})
