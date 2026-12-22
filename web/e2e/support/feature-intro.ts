import type { Page } from '@playwright/test'
import { currentFeatureIntroId } from '../../app/copy/featureIntro'
import { featureIntroSeenKey } from '../../app/composables/useFeatureIntro'

/**
 * Marks the current one-time feature intro as already seen for `memberId` before the app starts, so a flow about
 * another screen is not blocked by its sheet on Home. Production behaviour is untouched; only the test session's
 * localStorage carries the marker the app itself writes when a member dismisses it. A sessionStorage marker makes it
 * seed once per page/session: after the app clears her localStorage on account deletion, a later navigation must not
 * write the marker back. The same marker is also set on the page that is already open, so a flow that reaches Home
 * through the sign-in screens can seed once the account exists.
 */
const seed = ([storageKey]: string[]) => {
  try {
    const seeded = `e2e:seeded:${storageKey}`
    if (window.sessionStorage.getItem(seeded) !== null) return
    window.sessionStorage.setItem(seeded, '1')
    window.localStorage.setItem(storageKey!, '1')
  } catch {
    // storage blocked: the flow will fail on the sheet instead of here
  }
}

export async function seedFeatureIntroSeen(page: Page, memberId: string): Promise<void> {
  const key = featureIntroSeenKey(currentFeatureIntroId, memberId)
  await page.addInitScript(seed, [key])
  await page.evaluate(seed, [key]).catch(() => {})
}
