import { fileURLToPath } from 'node:url'
import { addPlugin, defineNuxtModule } from 'nuxt/kit'

/**
 * Dev-only crypto.randomUUID fallback (app/utils/randomUuid.ts): an insecure LAN preview
 * boots @nuxt/a11y. Registered in $development before it, guarded by dev so builds omit it.
 */
export const randomUuidFallback = defineNuxtModule({
  meta: { name: 'libellus-random-uuid-fallback' },
  setup(_options, nuxt) {
    if (!nuxt.options.dev) return
    addPlugin({
      src: fileURLToPath(new URL('./runtime/randomUuid.client.ts', import.meta.url)),
      mode: 'client',
      order: -20,
    })
  },
})
