import { defineStore } from 'pinia'
import { ref } from 'vue'
import { DEFAULT_ACCENT, applyAccent, parseAccent, readAccent, removeAccent, writeAccent } from '~/utils/accent'

function deviceStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

// The head script paints the choice before boot. Read it when Customization
// first opens, and keep the live choice even when the device blocks storage.
export const useAccentStore = defineStore('accent', () => {
  const hex = ref<string>(DEFAULT_ACCENT)

  function apply(value: string) {
    hex.value = value
    if (typeof document !== 'undefined') applyAccent(document, value)
  }

  function start() {
    const storage = deviceStorage()
    apply(storage ? readAccent(storage) : DEFAULT_ACCENT)
  }

  function set(next: string) {
    const value = parseAccent(next)
    if (!value) return false
    const storage = deviceStorage()
    if (storage) writeAccent(storage, value)
    apply(value)
    return true
  }

  function reset() {
    const storage = deviceStorage()
    if (storage) removeAccent(storage)
    apply(DEFAULT_ACCENT)
  }

  start()
  return { hex, start, set, reset }
})
