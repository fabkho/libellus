import { minorVersion, type ReleaseNotes } from '~/utils/changelog'

/**
 * What's new (docs/OPERATIONS.md, "Releases"): the notes of the release this build
 * is (appConfig.release, embedded at build time by nuxt.config.ts) in a sheet.
 *
 * Manual only: nothing opens the sheet by itself. Profile → Version · What's new
 * opens it any time (`show`); one sheet for the whole app (layouts/tabs.vue).
 */
export function useWhatsNew() {
  const notes = useAppConfig().release as ReleaseNotes
  const open = useState('whatsNew.open', () => false)
  const minor = minorVersion(notes.version)

  function show() {
    open.value = true
  }

  return { notes, minor, open, show }
}
