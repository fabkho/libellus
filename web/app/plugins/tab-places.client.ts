import { START_LOCATION } from 'vue-router'
import { tabPlaces } from '~/utils/tabPlaces'

/**
 * Each page of the shell keeps its place (utils/tabPlaces.ts): whatever leaves
 * one — a tab, a book, the search palette — notes how far down it was first,
 * before the next page renders and the scroll clamps to the top. A router
 * hook, so it runs before the DOM changes even when the tab bar is not there
 * to see the navigation.
 */
export default defineNuxtPlugin(() => {
  const router = useRouter()
  router.beforeEach((_to, from) => {
    if (from === START_LOCATION || from.meta.layout !== 'tabs') return
    tabPlaces.leave(from.path, window.scrollY, Boolean(from.meta.pushed))
  })
})
