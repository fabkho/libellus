import type { Component } from 'vue'
import FeatureIntroArtAccentGlass from './FeatureIntroArtAccentGlass.vue'
import FeatureIntroArtReadingCards from './FeatureIntroArtReadingCards.vue'
import FeatureIntroArtReadingGoal from './FeatureIntroArtReadingGoal.vue'
import FeatureIntroArtReadingStats from './FeatureIntroArtReadingStats.vue'
import FeatureIntroArtFriendsFollows from './FeatureIntroArtFriendsFollows.vue'
import FeatureIntroArtFriendsReading from './FeatureIntroArtFriendsReading.vue'
import FeatureIntroArtFriendsWeek from './FeatureIntroArtFriendsWeek.vue'
import FeatureIntroArtNotificationsBell from './FeatureIntroArtNotificationsBell.vue'
import FeatureIntroArtNotificationsToggles from './FeatureIntroArtNotificationsToggles.vue'

/**
 * The drawings a feature introduction's tip may name in its `art` field (copy/featureIntro.ts). Add a component here
 * to make a drawing reusable; a name this build does not know draws the quiet fallback icon in FeatureIntroArt.vue.
 */
export const featureIntroArt: Record<string, Component> = {
  'reading-stats': FeatureIntroArtReadingStats,
  'reading-goal': FeatureIntroArtReadingGoal,
  'accent-glass': FeatureIntroArtAccentGlass,
  'reading-cards-titles': FeatureIntroArtReadingCards,
  'friends-reading': FeatureIntroArtFriendsReading,
  'friends-week': FeatureIntroArtFriendsWeek,
  'friends-follows': FeatureIntroArtFriendsFollows,
  'notifications-bell': FeatureIntroArtNotificationsBell,
  'notifications-toggles': FeatureIntroArtNotificationsToggles,
}

/** The drawing for `name`, or null when this build does not know it (falls back to the icon). */
export function featureIntroDrawing(name: string): Component | null {
  return featureIntroArt[name] ?? null
}
