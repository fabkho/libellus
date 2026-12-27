import { defineStore } from 'pinia'
import { useSessionStore } from '~/stores/session'
import { isShelfOwner } from '~/utils/shelfOwner'

export const READING_LAYOUTS = ['list', 'accordion', 'depth'] as const
export type ReadingLayout = (typeof READING_LAYOUTS)[number]
/** The gallery layouts (HomeReadingGallery only draws these two). */
export type ReadingGalleryLayout = Exclude<ReadingLayout, 'list'>

// Like Glass this lives on the device and survives sign-out; with no stored choice the owner keeps
// the Accordion gallery she has always had, while every other member stays on the familiar list.
const KEY = 'libellus-reading-layout'

/** The member's default when nothing is stored: the owner's Accordion, everyone else's list. */
export function defaultReadingLayout(owner: boolean): ReadingLayout {
  return owner ? 'accordion' : 'list'
}

function readStored(): ReadingLayout | null {
  try {
    if (!import.meta.client) return null
    const raw = window.localStorage.getItem(KEY)
    return raw && (READING_LAYOUTS as readonly string[]).includes(raw) ? (raw as ReadingLayout) : null
  } catch {
    // Storage blocked: the picker still works for this visit.
    return null
  }
}

export const useReadingLayoutStore = defineStore('readingLayout', () => {
  const session = useSessionStore()
  const { shelfOwnerId } = useRuntimeConfig().public
  const owner = computed(() => isShelfOwner(session.member?.id, shelfOwnerId))
  const stored = ref<ReadingLayout | null>(readStored())
  const layout = computed<ReadingLayout>(() => stored.value ?? defaultReadingLayout(owner.value))

  function set(next: ReadingLayout) {
    stored.value = next
    try {
      window.localStorage.setItem(KEY, next)
    } catch {
      // Keep the in-memory choice.
    }
  }

  /** Back to this member's default (clear the device key). */
  function reset() {
    stored.value = null
    try {
      window.localStorage.removeItem(KEY)
    } catch {
      // The in-memory default still applies.
    }
  }

  return { layout, set, reset }
})
