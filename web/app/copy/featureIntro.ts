import { READING_GOAL_ROW, rowHighlightLocation } from '~/utils/rowHighlight'

/**
 * The one-time "Good to know" introductions (composables/useFeatureIntro.ts,
 * components/shell/FeatureIntroSheet.vue). A definition is plain data: an id
 * (also the storage key and the release it belongs to), the eyebrow, the serif
 * title, the tips with their art name and the action labels. All words come
 * from the app's message files (`featureIntro.*`) so every language sees its
 * own copy.
 *
 * Adding a future release's introduction: give it a new `id` (for example
 * `<screen>-<feature>-<yyyy-mm>`), add it to the Home queue below, point the
 * screen's trigger at it, and make sure every `art` is a name in
 * `components/shell/featureIntroDrawings.ts` — an unknown name falls back to
 * the quiet icon. A new id is unseen once per member and device, so it appears
 * even where an older intro was already dismissed.
 */
export type FeatureIntroTip = {
  id: string
  title: string
  text: string
  /** A drawing name from `components/shell/featureIntroDrawings.ts`. */
  art: string
}

export type FeatureIntro = {
  id: string
  eyebrow: string
  title: string
  tips: readonly FeatureIntroTip[]
  /** The full-width primary action at the foot of the sheet ("Get me there"). */
  dismissLabel: string
  /** The round ✕'s accessible name. */
  closeLabel: string
}

export const featureIntroIds = {
  homeReadingStatsGoal: 'home-reading-stats-goal-2026-12',
  homeCustomization: 'home-customization-2026-12',
  friendsPage: 'friends-page-2026-12',
  notifications: 'notifications-2027-01',
} as const

export type FeatureIntroId = (typeof featureIntroIds)[keyof typeof featureIntroIds]

/** The reading-stats intro id, kept for callers that named the release before Home queued two intros. */
export const currentFeatureIntroId: string = featureIntroIds.homeReadingStatsGoal

/**
 * The order Home's one-time intros queue in: older releases first, the newest
 * last. The screen shows one at a time and never chains them in one visit, so
 * the next unseen id waits for the next launch (layouts/tabs.vue).
 */
export const homeFeatureIntroOrder: readonly FeatureIntroId[] = [
  featureIntroIds.homeReadingStatsGoal,
  featureIntroIds.homeCustomization,
  featureIntroIds.friendsPage,
  featureIntroIds.notifications,
]

/** An intro's words in the active language. */
export function featureIntroCopy(
  t: (key: string) => string,
  id: FeatureIntroId = featureIntroIds.homeReadingStatsGoal,
): FeatureIntro {
  if (id === featureIntroIds.homeCustomization) {
    const key = 'featureIntro.customization'
    return {
      id,
      eyebrow: t(`${key}.eyebrow`),
      title: t(`${key}.title`),
      tips: [
        {
          id: 'look',
          title: t(`${key}.tips.look.title`),
          text: t(`${key}.tips.look.text`),
          art: 'accent-glass',
        },
        {
          id: 'reading',
          title: t(`${key}.tips.reading.title`),
          text: t(`${key}.tips.reading.text`),
          art: 'reading-cards-titles',
        },
      ],
      dismissLabel: t(`${key}.action`),
      closeLabel: t(`${key}.close`),
    }
  }
  if (id === featureIntroIds.friendsPage) {
    const key = 'featureIntro.friends'
    return {
      id,
      eyebrow: t(`${key}.eyebrow`),
      title: t(`${key}.title`),
      tips: [
        {
          id: 'progress',
          title: t(`${key}.tips.progress.title`),
          text: t(`${key}.tips.progress.text`),
          art: 'friends-reading',
        },
        {
          id: 'week',
          title: t(`${key}.tips.week.title`),
          text: t(`${key}.tips.week.text`),
          art: 'friends-week',
        },
        {
          id: 'discover',
          title: t(`${key}.tips.discover.title`),
          text: t(`${key}.tips.discover.text`),
          art: 'friends-follows',
        },
      ],
      dismissLabel: t(`${key}.action`),
      closeLabel: t(`${key}.close`),
    }
  }
  if (id === featureIntroIds.notifications) {
    const key = 'featureIntro.notifications'
    return {
      id,
      eyebrow: t(`${key}.eyebrow`),
      title: t(`${key}.title`),
      tips: [
        {
          id: 'device',
          title: t(`${key}.tips.device.title`),
          text: t(`${key}.tips.device.text`),
          art: 'notifications-bell',
        },
        {
          id: 'choices',
          title: t(`${key}.tips.choices.title`),
          text: t(`${key}.tips.choices.text`),
          art: 'notifications-toggles',
        },
      ],
      dismissLabel: t(`${key}.action`),
      closeLabel: t(`${key}.close`),
    }
  }

  return {
    id: featureIntroIds.homeReadingStatsGoal,
    eyebrow: t('featureIntro.eyebrow'),
    title: t('featureIntro.title'),
    tips: [
      { id: 'reading-stats', title: t('featureIntro.tips.stats.title'), text: t('featureIntro.tips.stats.text'), art: 'reading-stats' },
      { id: 'reading-goal', title: t('featureIntro.tips.goal.title'), text: t('featureIntro.tips.goal.text'), art: 'reading-goal' },
    ],
    dismissLabel: t('featureIntro.action'),
    closeLabel: t('featureIntro.close'),
  }
}

/**
 * Where an intro's primary action lands: Settings with the daily goal row
 * highlighted for the reading-stats intro, Customization for its own intro,
 * Friends for the Friends page release and Notifications for the notifications release.
 */
export function featureIntroActionTarget(
  id: FeatureIntroId = featureIntroIds.homeReadingStatsGoal,
): { path: string; query?: Record<string, string> } {
  if (id === featureIntroIds.homeCustomization) return { path: '/profile/customization' }
  if (id === featureIntroIds.friendsPage) return { path: '/friends' }
  if (id === featureIntroIds.notifications) return { path: '/profile/notifications' }
  return rowHighlightLocation('/profile/settings', READING_GOAL_ROW)
}
