import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

// F4 follow graph UI: the hero counts row and the follow-list sheet's source contracts (social follow graph).
// The components live under components/friends; check:sfc compiles them, this pins their gating, keys,
// test ids, store/action wiring and the close-before-route order.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const stripHtmlComments = (text: string) => {
  let out = ''
  let rest = text
  for (;;) {
    const start = rest.indexOf('<!--')
    if (start < 0) return out + rest
    const end = rest.indexOf('-->', start + 4)
    if (end < 0) return out + rest
    out += rest.slice(0, start)
    rest = rest.slice(end + 3)
  }
}
const code = (source: string) =>
  squash(
    stripHtmlComments(source)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, ''),
  )
const counts = code(read('../app/components/friends/MemberFollowsCounts.vue'))
const sheet = code(read('../app/components/friends/MemberFollowsSheet.vue'))

describe('MemberFollowsCounts', () => {
  it('gates the row through followCountSides with counts, visible and follows', () => {
    expect(counts).toContain("import { followCountSides, type FollowCountSide } from '~/utils/people'")
    expect(counts).toContain('counts: MemberFollowCounts | null')
    expect(counts).toContain('visible?: boolean')
    expect(counts).toContain('follows?: boolean')
    expect(counts).toContain('followCountSides(props.counts, props.visible, props.follows)')
    expect(counts).toContain('v-if="ordered.length"')
  })

  it('emits the opened list and renders a 44 pt dialog button only for counts above zero', () => {
    expect(counts).toContain('defineEmits<{ open: [list: FollowsList] }>()')
    expect(counts).toContain('@click="emit(\'open\', side.list)"')
    expect(counts).toContain('aria-haspopup="dialog"')
    expect(counts).toContain('min-h-(--size-touch) min-w-(--size-touch)')
    expect(counts).toContain('v-if="side.interactive"')
    expect(counts).toContain('v-else')
    expect(counts).toContain('data-testid="member.followsCounts"')
    expect(counts).toContain("'member.followingCount'")
    expect(counts).toContain("'member.followersCount'")
  })

  it('uses the quiet line and label keys', () => {
    for (const key of [
      'member.followingCount',
      'member.followersCount',
      'member.followingCountLabel',
      'member.followersCountLabel',
    ]) {
      expect(counts).toContain(key)
    }
  })
})

describe('MemberFollowsSheet', () => {
  it('is one UiSheet reused for following/followers with the target name as quiet title line', () => {
    expect(sheet).toContain('import type { FollowsList, MemberFollow } from \'~/data/socialShapes\'')
    expect(sheet).toContain('memberId: string; list: FollowsList; name?: string')
    expect(sheet).toContain('testid="member.followSheet"')
    expect(sheet).toContain(':title="title"')
    expect(sheet).toContain('t(`member.followsTitle.${props.list}`)')
    expect(sheet).toContain('data-testid="member.followSheet.title"')
    expect(sheet).toContain('data-testid="member.followSheet.list"')
  })

  it('pages the F1 follow-list store, appends near the end and offers Show more', () => {
    expect(sheet).toContain('members.loadFollows(props.memberId, props.list)')
    expect(sheet).toContain('members.loadMoreFollows(props.memberId, props.list)')
    expect(sheet).toContain('useMoreWhenNear')
    expect(sheet).toContain('ref="end"')
    expect(sheet).toContain('data-testid="member.followSheet.loadMore"')
    expect(sheet).toContain('member.followList.showMore')
    expect(sheet).toContain('member.followList.moreLabel')
    expect(sheet).toContain('FriendsRowPlaceholder')
    expect(sheet).toContain('kind="person"')
    expect(sheet).toContain('aria-busy="true"')
  })

  it('draws rows with FriendsAvatar and the F1 row actions, self non-link You, no actions', () => {
    expect(sheet).toContain('followListRowActions(row, viewerId.value)')
    expect(sheet).toContain('<FriendsAvatar :card="row"/>')
    expect(sheet).toContain('v-if="!actionsOf(row).self"')
    expect(sheet).toContain('v-else')
    expect(sheet).toContain('data-testid="member.followRow"')
    expect(sheet).toContain('data-testid="member.followRowMember"')
    expect(sheet).toContain('data-testid="member.followRowYou"')
    expect(sheet).toContain('v-if="actionsOf(row).more"')
    expect(sheet).toContain('data-testid="member.followRowMore"')
  })

  it('offers Follow/Requested and opens the nested MemberSheet with the row relation', () => {
    expect(sheet).toContain("actionsOf(row).face === 'offer'")
    expect(sheet).toContain('data-testid="member.followRowFollow"')
    expect(sheet).toContain("actionsOf(row).face === 'requested'")
    expect(sheet).toContain('data-testid="member.followRowRequested"')
    expect(sheet).toContain('member.followList.follow')
    expect(sheet).toContain('member.requested')
    expect(sheet).toContain('<FriendsMemberSheet')
    expect(sheet).toContain(':following="sheetRelation.following"')
    expect(sheet).toContain(':follower="sheetRelation.follower"')
    expect(sheet).toContain('@changed="memberChanged"')
    expect(sheet).toContain('members.load(memberId)')
  })

  it('calls social.follow with offline disabled/Offline and refreshes after the action', () => {
    expect(sheet).toContain('social.follow(row.id)')
    expect(sheet).toContain(':offline="!online"')
    expect(sheet).toContain(':disabled="pending.has(row.id)"')
    expect(sheet).toContain('members.loadFollows(memberId, list, { again: true })')
    expect(sheet).toContain('removed.add(row.id)')
  })

  it('closes the sheet before pushing the row profile route', () => {
    const chooseAt = sheet.indexOf('function chooseRow')
    expect(chooseAt).toBeGreaterThan(-1)
    const choose = sheet.slice(chooseAt, chooseAt + 180)
    expect(choose).toContain('pendingOpen.value = row.id')
    expect(choose.indexOf('open.value = false')).toBeGreaterThan(choose.indexOf('pendingOpen.value = row.id'))
    const watcherAt = sheet.indexOf('const id = pendingOpen.value')
    const next = sheet.indexOf('await nextTick()', watcherAt)
    const push = sheet.indexOf('await router.push(`/friends/${id}`)', watcherAt)
    expect(watcherAt).toBeGreaterThan(-1)
    expect(next).toBeGreaterThan(watcherAt)
    expect(push).toBeGreaterThan(next)
    expect(sheet).toContain('@click.prevent="chooseRow(row)"')
  })

  it('has loading, empty, error/retry, offline, refused and action-error states', () => {
    for (const id of [
      'member.followSheet.loading',
      'member.followSheet.empty',
      'member.followSheet.loadError',
      'member.followSheet.retry',
      'member.followSheet.offline',
      'member.followSheet.unavailable',
      'member.followSheet.actionError',
    ]) {
      expect(sheet).toContain(`data-testid="${id}"`)
    }
    for (const key of [
      'member.followList.emptyFollowing',
      'member.followList.emptyFollowers',
      'member.followList.loadError',
      'member.followList.unavailable',
      'member.followList.you',
      'member.retry',
      'member.offline',
    ]) {
      expect(sheet).toContain(key)
    }
  })
  it('matches the mock sheet: fixed header with name subtitle, 58 px rows, 34 px avatars and quiet Follow pills', () => {
    expect(sheet).toContain('header-mode="fixed"')
    expect(sheet).toContain('<template #title>')
    expect(sheet).toContain('class="subtitle mt-xs block truncate text-caption font-regular text-ink-muted"')
    expect(sheet).toContain('class="follow-list flex flex-col gap-sm pb-inset"')
    expect(sheet).toContain('--size-row: calc(var(--size-touch) + var(--spacing-inset))')
    expect(sheet).toContain('--size-avatar: calc(var(--size-button-sm) + var(--spacing-xxs))')
    expect(sheet).toContain('tone="quiet"')
    expect(sheet).toContain('class="follow"')
    expect(sheet).toContain('class="more flex size-(--size-touch)')
    expect(sheet).toContain('data-testid=\'member.followSheet.header\'')
    expect(sheet).toContain('data-testid=\'member.followSheet.sheetTitle\'')
    expect(sheet).toContain('data-testid=\'member.followSheet.close\'')
    expect(sheet).toContain('max-height: min(85dvh')
    expect(sheet).toContain('font-size: var(--text-title)')
  })

})
