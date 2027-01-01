// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { squash } from './support/source'
import {
  featureIntroActionTarget,
  featureIntroCopy,
  featureIntroIds,
  homeFeatureIntroOrder,
} from '@/copy/featureIntro'
import { featureIntroKeydown, inertApp } from '@/utils/featureIntroSheet'

/**
 * The one-time "Good to know" intro sheet (components/shell/FeatureIntroSheet.vue, copy/featureIntro.ts): its
 * framework-free behaviours pinned directly (inert app, Escape/Tab), its data in both languages and the art names, and
 * the sheet's template contract. Rendering, focus and the animations are exercised in e2e/feature-intro.spec.ts.
 */

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

function translatorFor(locale: 'en' | 'de') {
  const en = JSON.parse(readFileSync(join(web, 'i18n/locales', `${locale}.json`), 'utf8')) as Record<string, unknown>
  const lookup = (key: string) =>
    key.split('.').reduce<unknown>((at, part) => (typeof at === 'object' && at !== null ? (at as Record<string, unknown>)[part] : undefined), en)
  return (key: string) => String(lookup(key) ?? `MISSING ${key}`)
}

describe('FeatureIntroSheet helpers', () => {
  it('makes #__nuxt inert while open and restores its previous state on close', () => {
    const host = document.createElement('div')
    host.id = '__nuxt'
    document.body.appendChild(host)

    const restore = inertApp(document)
    expect(host.inert).toBe(true)
    restore()
    expect(host.inert).toBe(false)
    host.remove()
  })

  it('does not undo an inert state it did not set, and tolerates a missing host', () => {
    const host = document.createElement('div')
    host.id = '__nuxt'
    host.inert = true
    document.body.appendChild(host)
    const restore = inertApp(document)
    expect(host.inert).toBe(true)
    restore()
    expect(host.inert).toBe(true)
    host.remove()
    expect(() => inertApp(document)()).not.toThrow()
  })

  it('closes on Escape (preventDefault) and leaves other keys to the sheet', () => {
    const close = vi.fn()
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    expect(featureIntroKeydown(escape, close, [])).toBe(true)
    expect(close).toHaveBeenCalledTimes(1)
    expect(escape.defaultPrevented).toBe(true)

    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    expect(featureIntroKeydown(enter, close, [])).toBe(false)
    expect(close).toHaveBeenCalledTimes(1)
  })

})

describe('feature intro copy and art', () => {
  it('names all intro ids and keeps the reading-stats intro first in the Home queue, Notifications last', () => {
    expect(featureIntroIds.homeReadingStatsGoal).toBe('home-reading-stats-goal-2026-12')
    expect(featureIntroIds.homeCustomization).toBe('home-customization-2026-12')
    expect(featureIntroIds.friendsPage).toBe('friends-page-2026-12')
    expect(featureIntroIds.notifications).toBe('notifications-2027-01')
    expect(homeFeatureIntroOrder).toEqual([
      'home-reading-stats-goal-2026-12',
      'home-customization-2026-12',
      'friends-page-2026-12',
      'notifications-2027-01',
    ])
  })


  for (const locale of ['en', 'de'] as const) {
    it(`builds the ${locale} reading-stats eyebrow, title, two illustrated tips and action from the message file`, () => {
      const t = translatorFor(locale)
      const intro = featureIntroCopy(t, featureIntroIds.homeReadingStatsGoal)
      expect(intro.id).toBe(featureIntroIds.homeReadingStatsGoal)
      expect(intro.eyebrow).toBe(locale === 'en' ? 'Two tips' : 'Zwei Tipps')
      expect(intro.title).toBe(locale === 'en' ? 'Good to know' : 'Gut zu wissen')
      expect(intro.dismissLabel).toBe(locale === 'en' ? 'Get me there' : 'Bring mich hin')
      expect(intro.closeLabel).toBe(locale === 'en' ? 'Close tips' : 'Tipps schließen')
      expect(intro.tips).toHaveLength(2)
      expect(intro.tips.map((tip) => tip.art)).toEqual(['reading-stats', 'reading-goal'])
      for (const tip of intro.tips) {
        expect(tip.title).not.toMatch(/^MISSING/)
        expect(tip.text).not.toMatch(/^MISSING/)
        expect(tip.title).not.toBe('')
        expect(tip.text).not.toBe('')
      }
      expect(new Set(intro.tips.map((tip) => tip.id)).size).toBe(2)
    })

    it(`builds the ${locale} Customization intro with two tips, art names and action from the message file`, () => {
      const t = translatorFor(locale)
      const intro = featureIntroCopy(t, featureIntroIds.homeCustomization)
      expect(intro.id).toBe(featureIntroIds.homeCustomization)
      expect(intro.eyebrow).toBe(locale === 'en' ? 'Customization' : 'Anpassung')
      expect(intro.title).toBe(locale === 'en' ? 'New features' : 'Neue Funktionen')
      expect(intro.dismissLabel).toBe(locale === 'en' ? 'Get me there' : 'Bring mich hin')
      expect(intro.closeLabel).toBe(locale === 'en' ? 'Close tips' : 'Tipps schließen')
      expect(intro.tips).toHaveLength(2)
      expect(intro.tips.map((tip) => tip.art)).toEqual(['accent-glass', 'reading-cards-titles'])
      expect(intro.tips.map((tip) => tip.id)).toEqual(['look', 'reading'])
      for (const tip of intro.tips) {
        expect(tip.title).not.toMatch(/^MISSING/)
        expect(tip.text).not.toMatch(/^MISSING/)
        expect(tip.title).not.toBe('')
        expect(tip.text).not.toBe('')
      }
      expect(new Set(intro.tips.map((tip) => tip.id)).size).toBe(2)
    })

    it(`builds the ${locale} Friends intro with three tips, art names and action from the message file`, () => {
      const t = translatorFor(locale)
      const intro = featureIntroCopy(t, featureIntroIds.friendsPage)
      expect(intro.id).toBe(featureIntroIds.friendsPage)
      expect(intro.eyebrow).toBe(locale === 'en' ? 'Good to know' : 'Gut zu wissen')
      expect(intro.title).toBe(locale === 'en' ? "Your friends' reading" : 'Was deine Freunde lesen')
      expect(intro.dismissLabel).toBe(locale === 'en' ? 'See your friends' : 'Freunde ansehen')
      expect(intro.closeLabel).toBe(locale === 'en' ? 'Close tips' : 'Tipps schließen')
      expect(intro.tips).toHaveLength(3)
      expect(intro.tips.map((tip) => tip.art)).toEqual(['friends-reading', 'friends-week', 'friends-follows'])
      expect(intro.tips.map((tip) => tip.id)).toEqual(['progress', 'week', 'discover'])
      for (const tip of intro.tips) {
        expect(tip.title).not.toMatch(/^MISSING/)
        expect(tip.text).not.toMatch(/^MISSING/)
        expect(tip.title).not.toBe('')
        expect(tip.text).not.toBe('')
      }
      expect(new Set(intro.tips.map((tip) => tip.id)).size).toBe(3)
    })

    it(`builds the ${locale} Notifications intro with two tips, art names and action from the message file`, () => {
      const t = translatorFor(locale)
      const intro = featureIntroCopy(t, featureIntroIds.notifications)
      expect(intro.id).toBe(featureIntroIds.notifications)
      expect(intro.eyebrow).toBe(locale === 'en' ? 'Good to know' : 'Gut zu wissen')
      expect(intro.title).toBe(locale === 'en' ? 'Stay in the loop' : 'Auf dem Laufenden bleiben')
      expect(intro.dismissLabel).toBe(locale === 'en' ? 'Open Notifications' : 'Benachrichtigungen öffnen')
      expect(intro.closeLabel).toBe(locale === 'en' ? 'Close tips' : 'Tipps schließen')
      expect(intro.tips).toHaveLength(2)
      expect(intro.tips.map((tip) => tip.art)).toEqual(['notifications-bell', 'notifications-toggles'])
      expect(intro.tips.map((tip) => tip.id)).toEqual(['device', 'choices'])
      for (const tip of intro.tips) {
        expect(tip.title).not.toMatch(/^MISSING/)
        expect(tip.text).not.toMatch(/^MISSING/)
        expect(tip.title).not.toBe('')
        expect(tip.text).not.toBe('')
      }
      expect(new Set(intro.tips.map((tip) => tip.id)).size).toBe(2)
    })
  }

  it('sends the reading-stats action to Settings with the daily goal row highlighted, Customization to its page, Friends to /friends and Notifications to /profile/notifications', () => {
    expect(featureIntroActionTarget()).toEqual({ path: '/profile/settings', query: { highlight: 'profile.readingGoal' } })
    expect(featureIntroActionTarget(featureIntroIds.homeCustomization)).toEqual({ path: '/profile/customization' })
    expect(featureIntroActionTarget(featureIntroIds.friendsPage)).toEqual({ path: '/friends' })
    expect(featureIntroActionTarget(featureIntroIds.notifications)).toEqual({ path: '/profile/notifications' })
  })

  it('registers every drawing and falls back to null for an unknown art name', () => {
    const art = read('components/shell/featureIntroDrawings.ts')
    for (const [name, component] of [
      ['reading-stats', 'FeatureIntroArtReadingStats'],
      ['reading-goal', 'FeatureIntroArtReadingGoal'],
      ['accent-glass', 'FeatureIntroArtAccentGlass'],
      ['reading-cards-titles', 'FeatureIntroArtReadingCards'],
      ['friends-reading', 'FeatureIntroArtFriendsReading'],
      ['friends-week', 'FeatureIntroArtFriendsWeek'],
      ['friends-follows', 'FeatureIntroArtFriendsFollows'],
      ['notifications-bell', 'FeatureIntroArtNotificationsBell'],
      ['notifications-toggles', 'FeatureIntroArtNotificationsToggles'],
    ] as const) {
      expect(art).toContain(`'${name}': ${component}`)
    }
    expect(art).toContain('featureIntroArt[name] ?? null')
    const artComponent = read('components/shell/FeatureIntroArt.vue')
    expect(artComponent).toContain('featureIntro.artDrawing')
    expect(artComponent).toContain('featureIntro.artFallback')
    expect(artComponent).toContain('data-art')
  })

  it('draws every tip in the 76 × 72 line style with the app’s ink and accent tokens', () => {
    for (const name of [
      'FeatureIntroArtReadingStats.vue',
      'FeatureIntroArtReadingGoal.vue',
      'FeatureIntroArtAccentGlass.vue',
      'FeatureIntroArtReadingCards.vue',
      'FeatureIntroArtFriendsReading.vue',
      'FeatureIntroArtFriendsWeek.vue',
      'FeatureIntroArtFriendsFollows.vue',
      'FeatureIntroArtNotificationsBell.vue',
      'FeatureIntroArtNotificationsToggles.vue',
    ]) {
      const drawing = read(`components/shell/${name}`)
      expect(drawing).toContain('viewBox="0 0 76 72"')
      expect(drawing).toContain('stroke-ink-muted')
      expect(drawing).toContain('stroke-accent')
      expect(drawing).toContain('aria-hidden="true"')
    }
  })
})

describe('FeatureIntroSheet template contract', () => {
  const sheet = read('components/shell/FeatureIntroSheet.vue')

  it('is a bottom sheet dialog teleported to body with its scrim, grabber, eyebrow, serif title, close, tips and action', () => {
    expect(sheet).toContain('<Teleport to="body">')
    expect(sheet).toContain('role="dialog"')
    expect(sheet).toContain('aria-modal="true"')
    expect(sheet).toContain(':aria-labelledby="titleId"')
    expect(sheet).toContain('screen-bottom')
    expect(sheet).toContain('rounded-t-sheet')
    expect(sheet).toContain('bg-surface-sheet')
    expect(sheet).toContain('border-hairline-strong')
    expect(sheet).toContain('shadow-sheet')
    expect(sheet).toContain('font-serif')
    expect(sheet).toContain('text-large-title')
    for (const id of ['scrim', 'grabber', 'eyebrow', 'title', 'close', 'tips', 'tip', 'tipTitle', 'tipText', 'art', 'action']) {
      expect(sheet, id).toContain(`\${testid}.${id}`)
    }
    expect(squash(sheet)).toContain(squash('UiButton block'))
    expect(sheet).toContain('var(--safe-area-bottom)')
  })

  it('closes by ×, scrim, Escape and the action, and emits dismiss/action', () => {
    expect(sheet).toContain('@click="close"')
    expect(sheet).toContain('@click="act"')
    expect(sheet).toContain('featureIntroKeydown(event, close, [panel.value])')
    expect(sheet).toContain("emit('dismiss')")
    expect(sheet).toContain("emit('action')")
    expect(sheet).toMatch(/function close\(\)[\s\S]*?open\.value = false[\s\S]*?emit\('dismiss'\)/)
  })

  it('focuses the title on open, makes the app inert, restores focus and wraps Tab', () => {
    expect(sheet).toContain('ref="title"')
    expect(sheet).toContain('tabindex="-1"')
    expect(sheet).toContain('title.value?.focus({ preventScroll: true })')
    expect(sheet).toContain('inertApp(document)')
    expect(sheet).toContain('window.addEventListener(\'keydown\', onKeydown)')
    expect(sheet).toContain('trigger.focus({ preventScroll: true })')
    expect(sheet).toContain('if (trigger?.isConnected) trigger.focus({ preventScroll: true })')
  })

  it('uses the sheet transition tokens and turns transitions off under reduced motion', () => {
    expect(sheet).toContain('var(--duration-sheet)')
    expect(sheet).toContain('var(--duration-sheet-exit)')
    expect(sheet).toContain('@media (prefers-reduced-motion: reduce)')
    expect(sheet).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*?transition: none;/)
    expect(sheet).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*?transform: none;/)
  })
})
