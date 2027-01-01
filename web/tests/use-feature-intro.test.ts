import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_DATA_PREFIX } from '@/data/localData'

/**
 * One-time feature introductions (composables/useFeatureIntro.ts): unseen first, seen after any dismissal, kept per
 * intro id and member on the device under `libellus.`, survives a reload (fresh module reading localStorage), and
 * stays quiet where there is no window or storage refuses. The module's own reactive record is reset between cases
 * with `vi.resetModules`.
 */

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function memoryStorage(over: Partial<StorageLike> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
    ...over,
  }
}

async function freshComposable() {
  vi.resetModules()
  return import('~/composables/useFeatureIntro')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useFeatureIntro', () => {
  it('builds the key per intro id and member under the libellus. prefix', async () => {
    const { featureIntroSeenKey } = await freshComposable()
    const key = featureIntroSeenKey('home-reading-stats-goal-2026-12', 'm1')
    expect(key).toBe('libellus.featureIntro.home-reading-stats-goal-2026-12.m1')
    expect(key.startsWith(LOCAL_DATA_PREFIX)).toBe(true)
  })

  it('starts unseen, marks seen on dismiss, hides at once and writes the device record', async () => {
    const store = memoryStorage()
    vi.stubGlobal('window', { localStorage: store })
    const { featureIntroSeenKey, useFeatureIntro } = await freshComposable()
    const { beenSeen, markSeen } = useFeatureIntro()
    const intro = 'intro-first'
    const member = 'member-a'

    expect(beenSeen(intro, member)).toBe(false)
    markSeen(intro, member)
    expect(beenSeen(intro, member)).toBe(true)
    expect(store.getItem(featureIntroSeenKey(intro, member))).toBe('1')
  })

  it('stays seen after a reload (fresh module reading localStorage) and is per member and per intro', async () => {
    const store = memoryStorage()
    vi.stubGlobal('window', { localStorage: store })
    const first = await freshComposable()
    first.useFeatureIntro().markSeen('intro-one', 'member-a')

    // A new module instance is what a reload loads: only localStorage is left.
    const reloaded = await freshComposable()
    const { beenSeen } = reloaded.useFeatureIntro()
    expect(beenSeen('intro-one', 'member-a')).toBe(true)
    // Another member on the device and a future release with another id both start unseen.
    expect(beenSeen('intro-one', 'member-b')).toBe(false)
    expect(beenSeen('intro-two', 'member-a')).toBe(false)

    // Each current intro has its own id: unseen even where another intro id was already seen (independent of What's New).
    const { featureIntroIds } = await import('~/copy/featureIntro')
    expect(featureIntroIds.homeReadingStatsGoal).toBe('home-reading-stats-goal-2026-12')
    expect(featureIntroIds.homeCustomization).toBe('home-customization-2026-12')
    expect(featureIntroIds.friendsPage).toBe('friends-page-2026-12')
    expect(featureIntroIds.notifications).toBe('notifications-2027-01')
    expect(beenSeen(featureIntroIds.homeReadingStatsGoal, 'member-a')).toBe(false)
    expect(beenSeen(featureIntroIds.homeCustomization, 'member-a')).toBe(false)
    expect(beenSeen(featureIntroIds.friendsPage, 'member-a')).toBe(false)
    expect(beenSeen(featureIntroIds.notifications, 'member-a')).toBe(false)

    // A future intro appears once and then leaves its own record; the older one stays untouched.
    reloaded.useFeatureIntro().markSeen('intro-two', 'member-a')
    expect(beenSeen('intro-two', 'member-a')).toBe(true)
    expect(store.data.get(first.featureIntroSeenKey('intro-one', 'member-a'))).toBe('1')
    expect(store.data.get(reloaded.featureIntroSeenKey('intro-two', 'member-a'))).toBe('1')
  })

  it('keeps one member out of another member’s state when the member switches on the device', async () => {
    const store = memoryStorage()
    vi.stubGlobal('window', { localStorage: store })
    const { useFeatureIntro } = await freshComposable()
    const { beenSeen, markSeen } = useFeatureIntro()

    markSeen('intro-switch', 'member-a')
    expect(beenSeen('intro-switch', 'member-a')).toBe(true)
    expect(beenSeen('intro-switch', 'member-b')).toBe(false)
    expect(beenSeen('intro-switch', 'member-a')).toBe(true)
  })

  it('is safe without a window (SSR): unseen, and marking does not throw', async () => {
    vi.stubGlobal('window', undefined)
    const { useFeatureIntro } = await freshComposable()
    const { beenSeen, markSeen } = useFeatureIntro()
    expect(typeof window).toBe('undefined')
    expect(beenSeen('intro-ssr', 'member-a')).toBe(false)
    expect(() => markSeen('intro-ssr', 'member-a')).not.toThrow()
    expect(beenSeen('intro-ssr', 'member-a')).toBe(false)
  })

  it('is safe when storage refuses: a failing setItem still hides this session and getItem failures read as unseen', async () => {
    const store = memoryStorage({
      setItem: vi.fn(() => {
        throw new Error('quota exceeded')
      }),
    })
    vi.stubGlobal('window', { localStorage: store })
    const { useFeatureIntro } = await freshComposable()
    const { beenSeen, markSeen } = useFeatureIntro()

    expect(beenSeen('intro-blocked', 'member-a')).toBe(false)
    expect(() => markSeen('intro-blocked', 'member-a')).not.toThrow()
    expect(beenSeen('intro-blocked', 'member-a')).toBe(true)

    const broken = await freshComposable()
    const failing = memoryStorage({
      getItem: vi.fn(() => {
        throw new Error('storage blocked')
      }),
    })
    vi.stubGlobal('window', { localStorage: failing })
    expect(() => broken.useFeatureIntro().beenSeen('intro-broken', 'member-a')).not.toThrow()
    expect(broken.useFeatureIntro().beenSeen('intro-broken', 'member-a')).toBe(false)

    // localStorage itself throwing on access is the same quiet unseen.
    const getter = vi.fn(() => {
      throw new Error('access denied')
    })
    vi.stubGlobal('window', {
      get localStorage() {
        return getter()
      },
    })
    const denied = await freshComposable()
    expect(() => denied.useFeatureIntro().beenSeen('intro-denied', 'member-a')).not.toThrow()
    expect(denied.useFeatureIntro().beenSeen('intro-denied', 'member-a')).toBe(false)
    expect(() => denied.useFeatureIntro().markSeen('intro-denied', 'member-a')).not.toThrow()
  })

  it('ignores a missing member id', async () => {
    const store = memoryStorage()
    vi.stubGlobal('window', { localStorage: store })
    const { useFeatureIntro } = await freshComposable()
    const { beenSeen, markSeen } = useFeatureIntro()
    expect(beenSeen('intro-null', null)).toBe(false)
    expect(() => markSeen('intro-null', null)).not.toThrow()
    expect(store.setItem).not.toHaveBeenCalled()
    expect(beenSeen('intro-null', null)).toBe(false)
  })

  it('keeps the seen marker under the libellus. prefix that signing out clears', async () => {
    const store = memoryStorage()
    vi.stubGlobal('window', { localStorage: store })
    const { featureIntroSeenKey, useFeatureIntro } = await freshComposable()
    const { clearLocalData } = await import('@/data/localData')
    const key = featureIntroSeenKey('intro-clear', 'member-a')
    useFeatureIntro().markSeen('intro-clear', 'member-a')
    expect(store.data.has(key)).toBe(true)

    const entries = [...store.data.entries()]
    const storage = {
      get length() {
        return entries.length
      },
      key: (index: number) => entries[index]?.[0] ?? null,
      removeItem: (name: string) => {
        store.data.delete(name)
        const at = entries.findIndex(([k]) => k === name)
        if (at !== -1) entries.splice(at, 1)
      },
    }
    clearLocalData(storage)
    expect(store.data.has(key)).toBe(false)
  })
})
