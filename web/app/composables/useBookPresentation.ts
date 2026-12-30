import { computed, ref } from 'vue'
import { isShelfOwner } from '~/utils/shelfOwner'
import {
  BOOK_PRESENTATION_DEFAULT,
  bookPresentationMode,
  isBookPresentationMode,
  readBookPresentation,
  writeBookPresentation,
  type BookPresentationMode,
} from '~/utils/bookPresentation'

const stored = ref<BookPresentationMode>(BOOK_PRESENTATION_DEFAULT)
let loaded = false

function loadMode(): void {
  if (loaded || typeof window === 'undefined') return
  loaded = true
  stored.value = readBookPresentation(window.localStorage)
}

/**
 * The owner-only Book opening preference (`sheet` new detail sheet, `page` old Book page).
 * Non-owners never change it and their device value is ignored.
 */
export function useBookPresentation() {
  loadMode()
  const session = useSessionStore()
  const config = useRuntimeConfig().public as { shelfOwnerId?: unknown }
  const isOwner = computed(() => isShelfOwner(session.member?.id, config.shelfOwnerId))
  const mode = computed<BookPresentationMode>(() => bookPresentationMode(stored.value, isOwner.value))
  const page = computed(() => mode.value === 'page')

  function setMode(next: BookPresentationMode): void {
    if (!isOwner.value || !isBookPresentationMode(next)) return
    stored.value = next
    if (typeof window !== 'undefined') writeBookPresentation(window.localStorage, next)
  }

  return { isOwner, mode, page, setMode }
}
