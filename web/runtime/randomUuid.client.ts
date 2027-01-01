import { installRandomUuidFallback } from '../app/utils/randomUuid'

/**
 * Runs before @nuxt/a11y's default-order plugin: its app-init tab tracker calls
 * crypto.randomUUID(), which an insecure LAN dev preview (plain HTTP) does not have.
 */
export default defineNuxtPlugin({
  name: 'libellus:random-uuid',
  enforce: 'pre',
  setup() {
    installRandomUuidFallback()
  },
})
