import { computed, ref } from 'vue'

/** Dev-only comparison: `sheet` = new DetailSheet + scroll morph; `page` = Astra page-first morph. */
export type BookPresentationMode = 'sheet' | 'page'

const STORAGE_KEY = 'libellus.dev-book-presentation'
const mode = ref<BookPresentationMode>('sheet')
let loaded = false

function loadMode(): void {
  if (loaded || !import.meta.client || !import.meta.dev) return
  loaded = true
  try {
    if (localStorage.getItem(STORAGE_KEY) === 'page') mode.value = 'page'
  } catch {
    // Storage can be unavailable (private mode); the toggle still works for the session.
  }
}

export function useBookPresentation() {
  loadMode()
  const page = computed(() => mode.value === 'page')

  function setMode(next: BookPresentationMode): void {
    if (!import.meta.dev) return
    mode.value = next
    if (!import.meta.client) return
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Session-only fallback.
    }
  }

  function toggle(): void {
    setMode(page.value ? 'sheet' : 'page')
  }

  return { mode, page, setMode, toggle }
}
