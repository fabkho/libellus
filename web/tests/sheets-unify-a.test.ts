import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

/**
 * SHEETS-A source contracts (docs/plans/bottom-sheet-unification.md, PR 2–4 slice): the batch-A sheets use the
 * base standard title header (`header-mode="fixed" header-layout="title"`), drop the legacy close-only Done /
 * Cancel wiring, keep their real actions, and keep the domain's nested sheets mounted.
 */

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
const code = (path: string) =>
  squash(
    stripHtmlComments(read(`../app/components/${path}`)),
  )

const SHEETS = [
  'friends/AlsoAvatars.vue',
  'friends/BatchSheet.vue',
  'friends/BlockedSheet.vue',
  'friends/LikersSheet.vue',
  'friends/LinkSheet.vue',
  'friends/MemberFinishedSheet.vue',
  'friends/MemberWantSheet.vue',
  'friends/PrivacySheet.vue',
  'profile/ContactSheet.vue',
  'profile/LinksSheet.vue',
  'profile/Photo.vue',
  'profile/ReadingGoal.vue',
  'profile/ReadsSheet.vue',
  'profile/ReviewsSheet.vue',
  'profile/SocialLinksSheet.vue',
  'profile/SocialMenu.vue',
  'notes/AddChaptersSheet.vue',
  'notes/ChapterCountSheet.vue',
  'notes/ChapterSheet.vue',
  'notes/VisibilitySheet.vue',
  'together/Invitations.vue',
  'together/InviteSheet.vue',
  'together/MarkerSheet.vue',
  'together/MembersSheet.vue',
  'together/RoomMenu.vue',
  'together/SetupSheet.vue',
] as const

const CLOSE_ONLY = [
  'friends/LinkSheet.vue',
  'friends/PrivacySheet.vue',
  'notes/ChapterSheet.vue',
  'notes/VisibilitySheet.vue',
  'together/InviteSheet.vue',
  'together/MarkerSheet.vue',
  'together/MembersSheet.vue',
  'together/SetupSheet.vue',
] as const

const REAL_ACTIONS = {
  'profile/LinksSheet.vue': [
    ":action=\"online ? t('links.save') : t('common.offline')\"",
    ':action-disabled="links.saving || !changed || !online"',
    '@action="save()"',
  ],
  'profile/Photo.vue': [
    ":action=\"mode === 'crop' ? (!online ? t('common.offline') : busy ? t('photo.saving') : t('photo.save')) : undefined\"",
    ':action-disabled="busy || !online || !picture"',
    '@action="save"',
  ],
  'profile/ReadingGoal.vue': [
    ":action=\"online ? t('account.save') : t('common.offline')\"",
    ':action-disabled="!canSave || !validChange"',
    '@action="submit"',
  ],
  'profile/SocialLinksSheet.vue': [
    ":action=\"online ? t('socialLinks.save') : t('common.offline')\"",
    ':action-disabled="links.saving || !changed || !online"',
    '@action="save()"',
  ],
  'notes/AddChaptersSheet.vue': [
    ":action=\"busy ? t('notes.add.adding') : t('notes.add.action')\"",
    ':action-disabled="count === null || busy || !online"',
    '@action="add"',
  ],
  'notes/ChapterCountSheet.vue': [
    ":action=\"busy ? t('notes.editCount.saving') : t('notes.editCount.action')\"",
    ':action-disabled="count === null || busy || !online"',
    '@action="save"',
  ],
} as const

describe('sheets unify batch A', () => {
  it('every sheet is one base fixed/title UiSheet and no legacy cancel wiring is left', () => {
    for (const path of SHEETS) {
      const source = code(path)
      expect(source.match(/<UiSheet\b/g), path).toHaveLength(1)
      expect(source, path).toContain('<UiSheet')
      expect(source, path).toContain('header-mode="fixed"')
      expect(source, path).toContain('header-layout="title"')
      expect(source, path).not.toContain(':cancel')
      expect(source, path).not.toContain('header-layout="centered"')
      expect(source, path).not.toContain('header-mode="legacy"')
    }
  })

  it('close-only Done/Cancel actions are gone, with ✕ as the only close', () => {
    for (const path of CLOSE_ONLY) {
      const source = code(path)
      expect(source, path).not.toContain('@action')
      for (const gone of [
        ":action=\"t('privacy.done')\"",
        ":action=\"t('notes.done')\"",
        ":action=\"t('together.done')\"",
        ":action=\"t('together.setup.done')\"",
        ":action=\"created ? t('together.setup.done') : undefined\"",
      ]) {
        expect(source, path).not.toContain(gone)
      }
    }
  })

  it('real actions keep their handler, label and disabled/busy wiring', () => {
    for (const [path, parts] of Object.entries(REAL_ACTIONS)) {
      const source = code(path)
      for (const part of parts) expect(source, path).toContain(part)
    }
  })

  it('the setup wizard keeps a separate Back step action and no sheet-level action', () => {
    const setup = code('together/SetupSheet.vue')
    expect(setup).toContain(":back=\"!created && stepAt>0 ? t('together.setup.back') : undefined\"")
    expect(setup).toContain('@back="back"')
    expect(setup).toContain(':open="shownYet && open"')
    expect(setup).not.toContain('@action')
    expect(setup).not.toContain(':action')
  })

  it('nested sheets are kept mounted so their modal layer and Escape listener exist before the first open', () => {
    expect(code('friends/PrivacySheet.vue')).toContain('<FriendsBlockedSheet v-model:open="blockedOpen"/>')
    expect(code('friends/PrivacySheet.vue')).not.toContain('<FriendsBlockedSheet v-if')
    expect(code('friends/LinkSheet.vue')).toContain('<UiConfirm v-model:open="renewing"')
    expect(code('together/InviteSheet.vue')).toContain('<UiConfirm v-model:open="renewing"')
    expect(code('together/MembersSheet.vue')).toContain('<UiConfirm v-model:open="removeOpen"')
    expect(code('together/MembersSheet.vue')).toContain('<UiConfirm v-model:open="leaving"')
    expect(code('together/RoomMenu.vue')).toContain('<UiConfirm v-model:open="confirming"')
  })
})
