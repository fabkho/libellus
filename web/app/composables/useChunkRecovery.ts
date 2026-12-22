import { ref } from 'vue'
import { useRoute } from 'vue-router'
import { useAppUpdateStore } from '~/stores/appUpdate'
import type { ChunkRecoveryOutcome } from '~/utils/appUpdate'

/**
 * A place's part in the recovery from a lazy chunk that is gone after a deploy (utils/appUpdate.ts holds
 * the rules, plugins/app-update.client.ts the app-wide `app:chunkError` hook). The shared store path does
 * the version check and at most one automatic "activate the waiting worker and reload" per build and
 * route pattern; a place that catches its own failure calls `recover` and, when the outcome is `offer`,
 * shows "Update and retry" (`updateAndRetry`), which looks again and installs a waiting worker.
 */
export function useChunkRecovery() {
  const route = useRoute()
  const updates = useAppUpdateStore()
  const offered = ref(false)
  const recovering = ref(false)
  /** The route pattern, shared with the app-wide hook so both count as the same location. */
  const location = () => route.matched.at(-1)?.path ?? route.path

  async function recover(error: unknown): Promise<ChunkRecoveryOutcome> {
    recovering.value = true
    try {
      const outcome = await updates.recoverFromChunkFailure(error, location())
      if (outcome === 'offer') offered.value = true
      return outcome
    } finally {
      recovering.value = false
    }
  }

  async function updateAndRetry(): Promise<boolean> {
    if (recovering.value) return false
    recovering.value = true
    try {
      const outcome = await updates.retryChunkUpdate()
      offered.value = outcome !== 'updating'
      return outcome === 'updating'
    } catch {
      offered.value = true
      return false
    } finally {
      recovering.value = false
    }
  }

  return { offered, recovering, recover, updateAndRetry }
}
