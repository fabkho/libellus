import type { Page } from '@playwright/test'
import { homeFeatureIntroOrder } from '../../app/copy/featureIntro'
import { featureIntroSeenKey } from '../../app/composables/useFeatureIntro'

/**
 * Marks every current one-time feature intro as already seen for `memberId` before the app starts, so a flow about
 * another screen is not blocked by a "Good to know" sheet on Home. Production behaviour is untouched; only the test
 * session's localStorage carries the markers the app itself writes when a member dismisses an intro. A sessionStorage
 * marker makes them seed once per page/session: after the app clears her localStorage on account deletion, a later
 * navigation must not write the markers back. The same markers are also set on the page that is already open, so a
 * flow that reaches Home through the sign-in screens can seed once the account exists.
 */
const seed = ([storageKeys]: string[]) => {
  try {
    for (const storageKey of storageKeys) {
      const seeded = `e2e:seeded:${storageKey}`
      if (window.sessionStorage.getItem(seeded) !== null) continue
      window.sessionStorage.setItem(seeded, '1')
      window.localStorage.setItem(storageKey, '1')
    }
  } catch {
    // storage blocked: the flow will fail on the sheet instead of here
  }
}

export async function seedFeatureIntroSeen(page: Page, memberId: string): Promise<void> {
  const keys = homeFeatureIntroOrder.map((introId) => featureIntroSeenKey(introId, memberId))
  await page.addInitScript(seed, [keys])
  await page.evaluate(seed, [keys]).catch(() => { /* noop */ })
}
