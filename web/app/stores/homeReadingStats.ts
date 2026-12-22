import { defineStore } from 'pinia'
import { createHomeReadingStats, type HomeReadingStats } from '~/data/homeReadingStats'
import { useLibraryStore } from '~/stores/library'
import { useSessionStore } from '~/stores/session'
import { useSyncStore } from '~/stores/sync'
import { FRESH_MS } from '~/utils/fresh'

export const useHomeReadingStatsStore = defineStore('homeReadingStats', () => {
  const backend = useBackend()
  const online = useOnline()
  const repo = backend && createHomeReadingStats(backend, { online: () => online.value })
  const session = useSessionStore()
  const library = useLibraryStore()
  const sync = useSyncStore()
  const member = computed(() => session.member?.id)
  const goal = shallowRef<number | null | undefined>()
  const loadingGoal = ref(false)
  const goalLoadFailed = ref(false)
  const savingGoal = ref(false)
  const goalRevision = ref(0)

  // Do not show stats for a server snapshot that predates an optimistic library change.
  const heroKey = computed(() => (
    member.value && online.value && library.loaded && sync.ready && !sync.pending && !sync.syncing
      ? `${member.value}:${library.changes}:${goalRevision.value}` : null
  ))
  const snapshot = shallowRef<{ key: string; day: string; at: number; stats: HomeReadingStats } | null>(null)

  watch(member, () => {
    snapshot.value = null
    goal.value = undefined
    loadingGoal.value = false
    goalLoadFailed.value = false
    savingGoal.value = false
  })

  function snapshotFor(day: string) {
    const saved = snapshot.value
    return saved && saved.key === heroKey.value && saved.day === day ? saved : null
  }

  const statsFor = (day: string) => snapshotFor(day)?.stats ?? null

  async function loadHero(day: string, signal: AbortSignal) {
    const key = heroKey.value
    if (!key || !repo) {
      snapshot.value = null
      return
    }
    const saved = snapshotFor(day)
    const at = performance.now()
    if (saved && at - saved.at < FRESH_MS) return
    const stats = await repo.today(day, signal)
    if (signal.aborted || key !== heroKey.value) return
    snapshot.value = stats ? { key, day, at, stats } : null
  }

  async function loadGoal(signal: AbortSignal) {
    const id = member.value
    if (!id || !repo || !online.value) {
      loadingGoal.value = false
      return
    }
    const revision = goalRevision.value
    loadingGoal.value = true
    goalLoadFailed.value = false
    const pages = await repo.goal(id, signal)
    if (id !== member.value || signal.aborted) return
    loadingGoal.value = false
    if (revision !== goalRevision.value) return
    if (pages === undefined) goalLoadFailed.value = true
    else goal.value = pages
  }

  async function saveGoal(pages: number | null): Promise<boolean> {
    const id = member.value
    if (!id || !repo || !online.value || loadingGoal.value || goalLoadFailed.value || savingGoal.value || goal.value === undefined || pages === goal.value) return false
    savingGoal.value = true
    const saved = await repo.saveGoal(id, pages)
    if (id !== member.value) return false
    savingGoal.value = false
    if (saved) {
      goal.value = pages
      goalRevision.value++
    }
    return saved
  }

  return { member, heroKey, statsFor, loadHero, goal, loadingGoal, goalLoadFailed, savingGoal, loadGoal, saveGoal }
})
