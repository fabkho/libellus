import { ref } from 'vue'
import { LOCAL_DATA_PREFIX } from '~/data/localData'

/**
 * One-time feature introductions (copy/featureIntro.ts, components/shell/FeatureIntroSheet.vue), kept per intro id
 * and member in localStorage under the app's `libellus.` prefix, beside a module-level record so a dismissal hides
 * the intro at once across navigation without a reload. Because the key is under `libellus.`, signing out, a dead
 * session and deleting the account forget it with the rest of the member's local state (data/localData.ts). A new
 * release is a new intro id: it has not been seen and appears once again, independent of What's New's seen state.
 */
export const featureIntroSeenKey = (introId: string, memberId: string) =>
  `${LOCAL_DATA_PREFIX}featureIntro.${introId}.${memberId}`

const seen = ref<Record<string, boolean>>({})

/** `window.localStorage` when there is a browser; null in SSR or when storage is unavailable. */
function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

const pairKey = (introId: string, memberId: string) => `${introId}\u0000${memberId}`

function hasSeen(introId: string, memberId: string): boolean {
  if (seen.value[pairKey(introId, memberId)]) return true
  try {
    const store = storage()
    return store ? store.getItem(featureIntroSeenKey(introId, memberId)) !== null : false
  } catch {
    return false
  }
}

export function useFeatureIntro() {
  /** Whether this member has already dismissed the intro with this id on this device. */
  function beenSeen(introId: string, memberId: string | null | undefined): boolean {
    return memberId ? hasSeen(introId, memberId) : false
  }

  /** Dismissing the intro (any close path) remembers it for this session and on this device. */
  function markSeen(introId: string, memberId: string | null | undefined) {
    if (!memberId || typeof window === 'undefined') return
    seen.value = { ...seen.value, [pairKey(introId, memberId)]: true }
    const store = storage()
    if (!store) return
    try {
      store.setItem(featureIntroSeenKey(introId, memberId), '1')
    } catch {
      // storage blocked: the session's record still hides the intro at once
    }
  }

  return { beenSeen, markSeen }
}
