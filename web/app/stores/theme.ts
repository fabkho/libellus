import { defineStore } from 'pinia'

/**
 * Light, dark or the device's choice (utils/theme.ts has the rule). The store
 * holds what the Customization page shows and puts a choice on the page; the
 * page already wears the stored theme before the app boots, put there by the
 * inline script in nuxt.config.ts.
 */
export const useThemeStore = defineStore('theme', () => {
  const preference = ref<ThemePreference>(null)
  const deviceIsDark = ref(false)

  // The surface colour per theme, from tokens.json through nuxt.config.ts (appConfig).
  const colors = useAppConfig().themeColors as ThemeColors

  /** What is showing: the resolved preference (device when no choice is stored). */
  const theme = computed<Theme>(() => resolveTheme(preference.value, deviceIsDark.value))

  /** Run once by the theme plugin: reads the stored choice and follows the device. */
  function start() {
    if (!import.meta.client) return
    preference.value = readPreference(window.localStorage)
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    deviceIsDark.value = query.matches
    query.addEventListener('change', (event) => (deviceIsDark.value = event.matches))
  }

  /** Store a preference (`null` is the device's choice) and put it on the page at once. */
  function set(next: ThemePreference) {
    preference.value = next
    if (!import.meta.client) return
    writePreference(window.localStorage, next)
    applyPreference(document, next, colors)
  }
  /** The old switch's toggle; kept for callers that still flip the theme. */
  function toggle() {
    set(nextPreference(preference.value, deviceIsDark.value))
  }

  return { preference, theme, colors, start, set, toggle }
})
