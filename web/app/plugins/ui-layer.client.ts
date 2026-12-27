import { clearStaleUiLayer } from '~/utils/uiLayerState'

/**
 * Clears a stale modal-layer marker left in `history.state` when the page was
 * reloaded on a layer's own entry (the shared base's `useBackDismiss` marks open
 * layers with `history.state.uiLayer`; without this, the next open layer copies
 * the stale marker and the first Back is spent without closing anything). Runs
 * once at app boot, before any page or layer mounts; startup only so a bfcache
 * restore keeps the marker of its still-open layers.
 */
export default defineNuxtPlugin({
  name: 'libellus:ui-layer',
  enforce: 'pre',
  setup() {
    if (typeof window === 'undefined') return
    clearStaleUiLayer(window.history, window.location.href)
  },
})
