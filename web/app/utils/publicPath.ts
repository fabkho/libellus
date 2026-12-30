import { IMPRINT_ENABLED } from '~/legal/config'

/**
 * Addresses anyone may open, signed in or not: public reading page + Book cards (`/r/<token>`,
 * `/r/<token>/book/<book id>`, #171), privacy notice, deletion page, and when `IMPRINT_ENABLED`
 * (legal/config.ts) imprint (`/privacy`, `/delete-account`, `/imprint`; readable pre-account;
 * `/delete-account` for Google Play issue #90). Auth middleware lets them through without redirect.
 * Reading pages are left to network by service worker (nuxt.config.ts `navigateFallbackDenylist`), so
 * Pages Function (web/functions/r/[[path]].js) gives link-preview tags and real 404 for dead link;
 * legal pages are static and precached (offline). Tiny/framework-free, runs every navigation.
 */
export const PUBLIC_PATH = IMPRINT_ENABLED ? /^\/(r|privacy|delete-account|imprint)(\/|$)/ : /^\/(r|privacy|delete-account)(\/|$)/

export function isPublicPath(path: string): boolean {
  return PUBLIC_PATH.test(path)
}
