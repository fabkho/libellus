import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import type { BookSnapshot } from '../app/data/books'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { signUpMember } from '../tests/support/member'
import {
  createInviteCode,
  runTitle,
  serviceRoleKey,
  sql,
  stack,
  TEST_PUBLISHER,
  uniqueAppleId,
  uniqueEmail,
} from '../tests/support/stack'
import { expect, test } from './fixtures'
import { goto, signedIn, untilStill } from './support'

/**
 * Owner visual review of the Friends social profile (post-#893): the Days log's
 * replacement date and row motion, and the follow sheet's mock-matched layout,
 * in both WebKit and Chromium at phone widths.
 */

const SHOTS = fileURLToPath(new URL('../test-results/friends-visual/', import.meta.url))

const need = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

const book = (title: string, pages: number): BookSnapshot => ({
  title: runTitle(title),
  authors: ['Susanna Clarke'],
  isbn13: null,
  isbn10: null,
  pageCount: pages,
  year: 2020,
  language: 'en',
  publisher: TEST_PUBLISHER,
  description: 'A book written for the friends visual flow.',
  coverUrl: null,
  coverThumbhash: null,
  coverColors: null,
  source: 'apple',
  appleId: uniqueAppleId(),
  openLibraryEditionKey: null,
  openLibraryWorkKey: null,
})

async function name(id: string, value: string) {
  await sql('update auth.users set raw_user_meta_data = raw_user_meta_data || $2::jsonb where id = $1', [
    id,
    JSON.stringify({ name: value }),
  ])
}

async function plainMember(invite: string, value: string): Promise<{ id: string }> {
  const email = uniqueEmail('friend')
  const key = serviceRoleKey()
  const response = await fetch(`${stack.url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email, email_confirm: true, user_metadata: { name: value, invite_code: invite } }),
  })
  if (!response.ok) throw new Error(`Could not make ${value}: ${response.status} ${await response.text()}`)
  const made = (await response.json()) as { id: string }
  await name(made.id, value)
  return { id: made.id }
}

async function follow(follower: string, followee: string, accepted: boolean, minutesAgo: number) {
  await sql(
    `insert into public.follows (follower_id, followee_id, requested_at, accepted_at)
     values ($1, $2, now() - ($3::int * interval '1 minute'), $4)
     on conflict (follower_id, followee_id) do update
       set requested_at = excluded.requested_at, accepted_at = excluded.accepted_at, declined_at = null`,
    [follower, followee, minutesAgo, accepted ? new Date(Date.now() - minutesAgo * 60_000).toISOString() : null],
  )
}

async function readingProgress(
  entryId: string,
  progress: { page?: number; percent?: number } | null,
  days: { day: string; startPage?: number; endPage?: number; startPercent?: number; endPercent?: number }[] = [],
) {
  const [session] = await sql<{ id: string }>(
    'select id from public.reading_sessions where entry_id = $1 and outcome is null',
    [entryId],
  )
  if (!session) throw new Error('An open read has no session')
  if (progress?.page !== undefined) {
    await sql('update public.reading_sessions set progress_page = $2, progress_percent = null, progress_updated_at = now() where id = $1', [session.id, progress.page])
  } else if (progress?.percent !== undefined) {
    await sql('update public.reading_sessions set progress_percent = $2, progress_page = null, progress_updated_at = now() where id = $1', [session.id, progress.percent])
  }
  for (const day of days) {
    await sql(
      `insert into public.reading_progress_days (session_id, day, start_page, end_page, start_percent, end_percent)
       values ($1, $2, $3, $4, $5, $6)`,
      [session.id, day.day, day.startPage ?? null, day.endPage ?? null, day.startPercent ?? null, day.endPercent ?? null],
    )
  }
  return session.id
}

/** Anna (viewer) and Ida with nine followed members and three Days log reads. */
async function seed(page: Page) {
  const anna = await signedIn(page)
  await name(anna.id, 'Anna')
  const ida = await signUpMember()
  await name(ida.id, 'Ida')
  const invite = await createInviteCode({ maxUses: 60 })
  const names = ['Ben', 'Cleo', 'Dora', 'Eve', 'Finn', 'Gale', 'Hugo', 'Iris']
  const members = await Promise.all(names.map((label) => plainMember(invite, label)))
  // Ida follows Anna (the viewer's own row, You) and eight others, newest first.
  await follow(ida.id, anna.id, true, 1)
  for (const [index, member] of members.entries()) await follow(ida.id, need(member).id, true, index + 2)
  // Anna follows Ida (counts row), follows Cleo, and has a pending request to Dora.
  await follow(anna.id, ida.id, true, 0)
  await follow(anna.id, need(members[1]).id, true, 10)
  await follow(anna.id, need(members[2]).id, false, 11)

  const today = isoDay()
  const yesterday = addDays(today, -1)
  const library = createLibrary(ida.client)
  const ids: Record<string, string> = {}
  for (const [title, pages] of [['Tideglass', 300], ['Salt Hours', 260], ['The Long Finish', 220]] as const) {
    const added = await library.addToLibrary(book(title, pages), { status: 'reading', startedOn: addDays(today, -3) })
    if (added.error) throw new Error(`Could not add ${title}: ${added.error}`)
    ids[title] = added.data.id
  }
  await readingProgress(need(ids['Tideglass']), { page: 126 }, [
    { day: today, startPage: 100, endPage: 126 },
    { day: yesterday, startPage: 80, endPage: 100 },
  ])
  await readingProgress(need(ids['Salt Hours']), { page: 30 }, [
    { day: today, startPage: 10, endPage: 30 },
  ])
  await readingProgress(need(ids['The Long Finish']), { page: 25 }, [
    { day: yesterday, startPage: 5, endPage: 25 },
  ])
  return { anna, ida, today, yesterday }
}

export function visualSpec() {
  test.describe('Friends visual — sheet structure and Days motion', () => {

    test('follow sheet matches the mock structure at 390 and 360', async ({ page, browserName }) => {
      test.slow()
      const { ida } = await seed(page)
      await goto(page, `/friends/${ida.id}`)
      await untilStill(page)
      await page.getByTestId('member.followingCount').click()
      const sheet = page.getByTestId('member.followSheet')
      await expect(sheet).toBeVisible()
      await untilStill(page)
      await expect(sheet.getByTestId('member.followRow')).toHaveCount(9)
      await expect(sheet.getByTestId('member.followSheet.subtitle')).toHaveText('Ida')
      await expect(sheet).toHaveAccessibleDescription('Ida')
      await expect(sheet).toHaveAccessibleName(en.member.followsTitle.following)

      const heading = sheet.getByRole('heading', { level: 2, name: en.member.followsTitle.following })
      await expect(heading).toBeVisible()
      const close = sheet.getByRole('button', { name: en.common.close })
      await expect(close).toBeVisible()
      await expect(close).toHaveAttribute('data-testid', 'member.followSheet.close')

      const row = (text: string) => sheet.getByTestId('member.followRow').filter({ hasText: text })
      const ben = row('Ben')
      const cleo = row('Cleo')
      const dora = row('Dora')
      const anna = row('Anna')
      await expect(ben.getByTestId('member.followRowFollow')).toHaveText(en.member.followList.follow)
      await expect(cleo.getByTestId('member.followRowFollowing')).toHaveText(en.member.following)
      await expect(dora.getByTestId('member.followRowRequested')).toHaveText(en.member.requested)
      await expect(anna.getByTestId('member.followRowYou')).toHaveText(en.member.followList.you)
      await expect(anna.getByTestId('member.followRowMore')).toHaveCount(0)

      const measured = await sheet.evaluate((panel) => {
        const cs = (el: Element) => getComputedStyle(el)
        const px = (el: Element, prop: string) => Number.parseFloat(getComputedStyle(el)[prop as 'width'])
        const heading = panel.querySelector('h2') as HTMLElement
        const subtitle = panel.querySelector('[data-testid="member.followSheet.subtitle"]') as HTMLElement
        const close = panel.querySelector('[data-testid="member.followSheet.close"]') as HTMLElement
        const rows = [...panel.querySelectorAll('[data-testid="member.followRow"]')] as HTMLElement[]
        const first = rows[0] as HTMLElement
        const second = rows[1] as HTMLElement
        const follow = panel.querySelector('[data-testid="member.followRowFollow"]') as HTMLElement
        const more = panel.querySelector('[data-testid="member.followRowMore"]') as HTMLElement
        const avatar = first.querySelector('[data-member-avatar]') as HTMLElement
        const firstStyle = cs(first)
        const headingStyle = cs(heading)
        const followStyle = cs(follow)
        const closeBox = close.getBoundingClientRect()
        const panelBox = panel.getBoundingClientRect()
        const headingBox = heading.getBoundingClientRect()
        const followBox = follow.getBoundingClientRect()
        return {
          panelRadius: cs(panel).borderTopLeftRadius,
          panelBackground: cs(panel).backgroundColor,
          grabber: Boolean(panel.querySelector('header span[aria-hidden="true"]')),
          headingSize: px(heading, 'fontSize'),
          headingLine: px(heading, 'lineHeight'),
          headingWeight: headingStyle.fontWeight,
          headingTracking: Number.parseFloat(headingStyle.letterSpacing),
          headingLeft: headingBox.left - panelBox.left,
          headingCentered: Math.abs(headingBox.left + headingBox.width / 2 - (panelBox.left + panelBox.width / 2)),
          subtitleSize: px(subtitle, 'fontSize'),
          subtitleLine: px(subtitle, 'lineHeight'),
          closeBox: { width: closeBox.width, height: closeBox.height, right: panelBox.right - closeBox.right, top: closeBox.top - panelBox.top },
          rowHeight: first.getBoundingClientRect().height,
          rowMinHeight: Number.parseFloat(firstStyle.minHeight),
          rowGap: Number.parseFloat(firstStyle.columnGap || firstStyle.gap),
          firstBorder: firstStyle.borderTopWidth,
          secondBorder: cs(second).borderTopWidth,
          avatar: { width: avatar.getBoundingClientRect().width, height: avatar.getBoundingClientRect().height, radius: Number.parseFloat(cs(avatar).borderTopLeftRadius) },
          follow: {
            height: followBox.height,
            radius: Number.parseFloat(followStyle.borderTopLeftRadius),
            fontSize: Number.parseFloat(followStyle.fontSize),
            weight: followStyle.fontWeight,
            paddingInline: Number.parseFloat(followStyle.paddingLeft),
          },
          more: { width: more.getBoundingClientRect().width, height: more.getBoundingClientRect().height },
        }
      })

      expect(measured.panelRadius).toBe('30px')
      expect(measured.panelBackground).not.toBe('rgba(0, 0, 0, 0)')
      expect(measured.grabber).toBe(true)
      expect(measured.headingSize).toBe(24)
      expect(measured.headingLine).toBe(27)
      expect(measured.headingWeight).toBe('500')
      expect(measured.headingTracking).toBeLessThanOrEqual(-0.5)
      expect(measured.headingLeft).toBeLessThan(40)
      expect(measured.headingCentered).toBeGreaterThan(20)
      expect(measured.subtitleSize).toBe(13)
      expect(measured.subtitleLine).toBe(18)
      expect(measured.closeBox.width).toBeGreaterThanOrEqual(44)
      expect(measured.closeBox.height).toBeGreaterThanOrEqual(44)
      expect(measured.closeBox.right).toBeCloseTo(12, 0)
      expect(measured.closeBox.top).toBeCloseTo(20, 0)
      expect(measured.rowHeight).toBeGreaterThanOrEqual(58)
      expect(measured.rowMinHeight).toBeGreaterThanOrEqual(58)
      expect(measured.rowGap).toBeGreaterThanOrEqual(8)
      expect(measured.firstBorder).toBe('0px')
      expect(measured.secondBorder).toBe('1px')
      expect(measured.avatar.width).toBeGreaterThanOrEqual(33)
      expect(measured.avatar.width).toBeLessThanOrEqual(36)
      expect(measured.avatar.height).toBe(measured.avatar.width)
      expect(measured.avatar.radius).toBeGreaterThanOrEqual(16)
      expect(measured.follow.height).toBeGreaterThanOrEqual(32)
      expect(measured.follow.radius).toBeGreaterThanOrEqual(16)
      expect(measured.follow.fontSize).toBe(13)
      expect(measured.follow.weight).toBe('500')
      expect(measured.follow.paddingInline).toBeGreaterThanOrEqual(12)
      expect(measured.more.width).toBeGreaterThanOrEqual(44)
      expect(measured.more.height).toBeGreaterThanOrEqual(44)

      // The list scrolls inside the sheet while the title stays in view.
      await page.setViewportSize({ width: 390, height: 640 })
      await untilStill(page)
      await sheet.evaluate((panel) => {
        const scroller = panel.querySelector('[data-sheet-body]') as HTMLElement | null
        if (scroller) scroller.scrollTop = scroller.scrollHeight
        else panel.scrollTop = panel.scrollHeight
      })
      await expect(heading).toBeVisible()
      const overflow = await sheet.evaluate((panel) => {
        const scroller = panel.querySelector('[data-sheet-body]') as HTMLElement | null
        const box = scroller ?? panel
        return { scrollHeight: box.scrollHeight, clientHeight: box.clientHeight, scrolled: box.scrollTop }
      })
      expect(overflow.scrollHeight).toBeGreaterThan(overflow.clientHeight)
      expect(overflow.scrolled).toBeGreaterThan(0)

      // 360 px: still fits, no horizontal overflow, action and more stay in view.
      await page.setViewportSize({ width: 360, height: 800 })
      await untilStill(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const at360 = await page.evaluate(() => {
        const panel = document.querySelector('[data-testid="member.followSheet"]') as HTMLElement
        const box = panel.getBoundingClientRect()
        const follow = panel.querySelector('[data-testid="member.followRowFollow"]') as HTMLElement
        const more = panel.querySelector('[data-testid="member.followRowMore"]') as HTMLElement
        return {
          width: Math.round(box.width),
          followRight: follow.getBoundingClientRect().right,
          moreRight: more.getBoundingClientRect().right,
          panelRight: box.right,
        }
      })
      expect(at360.width).toBe(360)
      expect(at360.followRight).toBeLessThanOrEqual(at360.panelRight + 1)
      expect(at360.moreRight).toBeLessThanOrEqual(at360.panelRight + 1)

      // Screenshot at the mock's 390 × 844 dark 2× view for side-by-side review.
      await page.setViewportSize({ width: 390, height: 844 })
      await untilStill(page)
      await page.evaluate(() => document.fonts.ready)
      await mkdir(SHOTS, { recursive: true })
      await page.screenshot({ path: join(SHOTS, `following-${browserName}-390x844.png`) })
    })

    test('Days log rolls the date reel and animates only changed rows', async ({ page, browserName }) => {
      test.slow()
      const { ida, today, yesterday } = await seed(page)
      await goto(page, `/friends/${ida.id}`)
      await untilStill(page)
      const heading = page.getByTestId('member.logHeading')
      const keptTitle = runTitle('Tideglass')
      await expect(heading).toHaveAttribute('data-day', today)
      await expect(heading.locator('.date-stop')).toHaveCount(7)
      await expect(page.getByTestId('member.logBook')).toHaveCount(2)

      await page.evaluate((title) => {
        const w = window as unknown as {
          __seen: {
            dateTransitions: string[]
            animations: { id: string | null; text: string; duration: number; isKept: boolean }[]
          }
          __keptRow?: Element
        }
        w.__seen = { dateTransitions: [], animations: [] }
        const leaf = document.querySelector('[data-testid="member.logLeaf"]') as HTMLElement
        const headingEl = document.querySelector('[data-testid="member.logHeading"]') as HTMLElement
        const reel = headingEl
        const kept = [...leaf.querySelectorAll('[data-testid="member.logBook"]')].find((el) => el.textContent?.includes(title)) as Element
        w.__keptRow = kept
        reel.addEventListener('transitionrun', (event) => {
          if ((event as TransitionEvent).propertyName === 'transform') w.__seen.dateTransitions.push((event.target as HTMLElement).textContent ?? '')
        })
        const original = Element.prototype.animate
        Element.prototype.animate = function (frames, options) {
          const animation = original.call(this, frames, options)
          const config = typeof options === 'object' && options !== null ? options : {}
          w.__seen.animations.push({
            id: config.id ?? null,
            text: this.textContent ?? '',
            duration: typeof config.duration === 'number' ? config.duration : Number.parseFloat(String(config.duration ?? '0')) || 0,
            isKept: this === kept,
          })
          return animation
        }
      }, keptTitle)

      const yesterdayButton = page.locator(`[data-testid="member.logDay"][data-day="${yesterday}"]`)
      await yesterdayButton.click()
      await expect(heading).toHaveAttribute('data-day', yesterday)
      await expect(heading.locator('.date-stop').filter({ hasText: en.common.yesterday.split('{date}')[0] })).toHaveCount(1)
      await expect.poll(() => page.evaluate(() => (window as unknown as { __seen: { dateTransitions: string[] } }).__seen.dateTransitions.length)).toBeGreaterThan(0)
      await expect.poll(() => page.evaluate(() => {
        const seen = (window as unknown as { __seen: { animations: { id: string | null; text: string }[] } }).__seen.animations
        return {
          leave: seen.filter((a) => a.id === 'log-row-leave').map((a) => a.text).join(' '),
          enter: seen.filter((a) => a.id === 'log-row-enter').map((a) => a.text).join(' '),
        }
      })).toEqual({ leave: expect.stringContaining(runTitle('Salt Hours')), enter: expect.stringContaining(runTitle('The Long Finish')) })
      const seen = await page.evaluate(() => (window as unknown as {
        __seen: { animations: { id: string | null; text: string; duration: number; isKept: boolean }[] }
      }).__seen)
      expect(seen.animations.every((a) => !a.isKept)).toBe(true)
      expect(seen.animations.filter((a) => a.id === 'log-row-leave').map((a) => a.duration)).toEqual([100])
      expect(seen.animations.filter((a) => a.id === 'log-row-enter').map((a) => a.duration)).toEqual([150])
      const retained = await page.evaluate((title) => {
        const leaf = document.querySelector('[data-testid="member.logLeaf"]') as HTMLElement
        const row = [...leaf.querySelectorAll('[data-testid="member.logBook"]')].find((el) => el.textContent?.includes(title)) as Element | undefined
        return {
          same: row === (window as unknown as { __keptRow?: Element }).__keptRow,
          opacity: row ? getComputedStyle(row).opacity : null,
          end: row?.querySelector('[data-testid="member.logEnd"]')?.textContent ?? '',
          rows: [...leaf.querySelectorAll('[data-testid="member.logBook"]')].map((item) => item.getBoundingClientRect()),
        }
      }, keptTitle)
      expect(retained.same).toBe(true)
      expect(retained.opacity).toBe('1')
      expect(retained.end).toContain('100')
      expect(retained.rows).toHaveLength(2)
      const [firstRow, secondRow] = retained.rows
      expect(firstRow && secondRow && firstRow.bottom <= secondRow.top + 1).toBe(true)

      await mkdir(SHOTS, { recursive: true })
      await page.getByTestId('member.log').evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: join(SHOTS, `days-${browserName}-390x844.png`) })

      // Reduce Motion swaps the date and rows without animation.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.locator(`[data-testid="member.logDay"][data-day="${today}"]`).click()
      await expect(heading).toHaveAttribute('data-day', today)
      const reduced = await page.evaluate(() => {
        const leaf = document.querySelector('[data-testid="member.logLeaf"]') as HTMLElement
        const stop = document.querySelector('[data-testid="member.logHeading"] .date-stop') as Element
        const entry = leaf.querySelector('.entry') as Element
        return {
          transition: getComputedStyle(stop).transitionProperty,
          entryTransition: getComputedStyle(entry).transitionProperty,
          animations: (document.querySelector('[data-testid="member.log"]') as HTMLElement).getAnimations({ subtree: true }).length,
          books: leaf.querySelectorAll('[data-testid="member.logBook"]').length,
        }
      })
      expect(reduced).toEqual({ transition: 'none', entryTransition: 'none', animations: 0, books: 2 })
    })
  })
}
