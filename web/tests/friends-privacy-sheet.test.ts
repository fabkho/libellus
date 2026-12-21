import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '../i18n/locales/en.json' with { type: 'json' }
import de from '../i18n/locales/de.json' with { type: 'json' }

/**
 * The privacy and follow-link sheets before her settings are known (social v1, U1; `components/friends/
 * {Privacy,Link}Sheet.vue`). `web/` mounts no SFC (`vitest.config.ts` is plain Node, no Vue plugin), so this
 * reads the two templates the way `page-ref-chip.test.ts` reads its component: the loading/unavailable
 * branch must come before any guessed answer, the confirmed states keep their test ids, and the copy says
 * what a public account really is.
 */

const source = (path: string) => readFileSync(new URL(`../app/${path}`, import.meta.url), 'utf8')
const PRIVACY = source('components/friends/PrivacySheet.vue')
const LINK = source('components/friends/LinkSheet.vue')

describe('the privacy sheet', () => {
  it('draws no switch until her settings are known', () => {
    expect(PRIVACY).toContain('<template v-if="social.mine">')
    expect(PRIVACY).toContain(':aria-checked="social.mine.private"')
    expect(PRIVACY).toContain(':aria-checked="social.mine.sections[section]"')
    expect(PRIVACY).not.toContain('social.mine?.private ?? false')
    expect(PRIVACY).not.toContain('social.mine?.sections[section] ?? true')
    expect(PRIVACY).toContain('v-else-if="!social.errors.load"')
  })

  it('shows loading and an unavailable/retry state, and keeps the existing test ids', () => {
    for (const id of ['privacy.loading', 'privacy.loadError', 'privacy.retry', 'privacy.private', 'privacy.section.', 'privacy.blocked', 'privacy.error']) {
      expect(PRIVACY, id).toContain(id)
    }
    expect(PRIVACY).toContain("t('privacy.loading')")
    expect(PRIVACY).toContain("t('privacy.loadError')")
    expect(PRIVACY).toContain("t('privacy.retry')")
    expect(PRIVACY).toContain('social.errors.load')
    expect(PRIVACY).toContain('void social.load(true)')
    expect(PRIVACY).toContain('goPublic')
  })
})

describe('the follow link sheet', () => {
  it('does not present unknown settings as private', () => {
    expect(LINK).toContain('<p v-if="social.mine"')
    expect(LINK).toContain('social.mine.private ?')
    expect(LINK).not.toContain('social.mine?.private === false')
    expect(LINK).toContain('followLink.loading')
    expect(LINK).toContain('followLink.loadError')
    expect(LINK).toContain('followLink.retry')
    expect(LINK).toContain('social.errors.load')
    for (const id of ['followLink.value', 'followLink.share', 'followLink.copy', 'followLink.renew', 'followLink.outcome', 'followLink.error']) {
      expect(LINK, id).toContain(id)
    }
  })
})

describe('the copy says what a public account is', () => {
  it('speaks of what others see, not only followers, and says the link only helps find the profile', () => {
    expect(en.privacy.sections).toBe('What others see')
    expect(de.privacy.sections).toBe('Was andere sehen')
    expect(en.privacy.never.toLowerCase()).not.toContain('follower')
    expect(de.privacy.never.toLowerCase()).not.toContain('follower')
    expect(en.privacy.privateHint).toContain('signed-in member')
    expect(en.privacy.privateHint).toContain('follow link only helps')
    expect(en.privacy.goPublicText).toContain('signed-in member')
    expect(en.privacy.goPublicText).not.toContain('with your link')
    expect(en.privacy.goPublicText).toContain('declined requests are discarded')
    expect(en.privacy.goPublicText).toContain('mutual followers')
    expect(en.privacy.never).toContain('who follow you back')
    expect(en.followLink.textPublic).toContain('signed-in member')
    expect(en.followLink.textPublic).toContain('without asking')
    expect(en.followLink.textPrivate).toContain('Existing followers stay')
    expect(en.privacy.never).toContain('Blocked members and signed-out visitors')
  })
})
