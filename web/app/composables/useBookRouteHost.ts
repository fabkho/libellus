import { shallowRef } from 'vue'
import type { BookRoutePending } from '~/utils/bookRouteHost'

/**
 * Session-local hand-off between the `/book/<key>` route host (middleware) and
 * the signed-in shell's Book controller: the middleware lands on the origin
 * page and queues the sheet (or the missing-Book notice) for the shell to open.
 */
const queue = shallowRef<readonly BookRoutePending[]>([])

export function bookRoutePending() {
  return queue
}

export function queueBookRoute(entry: BookRoutePending): void {
  queue.value = [...queue.value, entry]
}

export function shiftBookRoute(): BookRoutePending | null {
  const next = queue.value[0] ?? null
  if (next) queue.value = queue.value.slice(1)
  return next
}

/** Clear hand-offs on shell loss (sign-out, account change or full unmount). */
export function clearBookRoutePending(): void {
  queue.value = []
}
