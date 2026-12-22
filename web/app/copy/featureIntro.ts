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
 * `<screen>-<feature>-<yyyy-mm>`), point the screen's trigger at it, and make
 * sure every `art` is a name in `components/shell/featureIntroDrawings.ts` — an
 * unknown name falls back to the quiet icon. A new id is unseen once per member
 * and device, so it appears even where an older intro was already dismissed.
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
} as const

export const currentFeatureIntroId: string = featureIntroIds.homeReadingStatsGoal

/** The current intro's words in the active language. */
export function featureIntroCopy(t: (key: string) => string): FeatureIntro {
  return {
    id: currentFeatureIntroId,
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

/** Where the current intro's primary action lands: Settings, with the daily goal row highlighted. */
export function featureIntroActionTarget() {
  return rowHighlightLocation('/profile/settings', READING_GOAL_ROW)
}
