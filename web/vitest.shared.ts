import { resolve as pathResolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REALTIME_CLIENT } from './realtime.config.ts'

export const resolvePath = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Shared Vitest plugins and aliases (vitest.config.ts integration suite, vitest.unit.config.ts stack-free suite).
export const plugins = [
  {
    // The feed, likes, library, friendsTab, session, stats and memberProfile stores read and write the device's copy only `import.meta.client`
    // (the app is an SPA, so always in the browser); in Node that flag is undefined. Only these stores, so no other test changes.
    name: 'libellus-stores-are-client',
    transform: (code: string, id: string) => (/\/app\/stores\/(feed|likes|library|friendsTab|session|stats|memberProfile|appUpdate)\.ts$/.test(id) ? code.replaceAll('import.meta.client', 'true') : null),
  },
]

export const resolve = {
  // `~` is Nuxt's alias for the same folder: the stores' own imports resolve in tests/social-store.test.ts.
  alias: {
    '@': resolvePath('./app'),
    '~': resolvePath('./app'),
    // The shared UI base, as Nuxt aliases it (`#layers/ui`, its layer's name; plain Node does not know it): the checkout `UI_LAYER` names, or the package.
    '#layers/ui': process.env.UI_LAYER ? pathResolve(process.env.UI_LAYER) : resolvePath('./node_modules/@fabkho/ui'),
    // The shared chat layer, the same way (`#layers/chat`): the checkout `CHAT_LAYER` names, or the package.
    '#layers/chat': process.env.CHAT_LAYER ? pathResolve(process.env.CHAT_LAYER) : resolvePath('./node_modules/@fabkho/chat'),
    // As in nuxt.config.ts: the suite exercises the client the app ships.
    '@supabase/realtime-js': resolvePath('./app/data/realtimeStub.ts'),
    // The real client, for the one place that loads it (realtime.config.ts).
    '#realtime-client': REALTIME_CLIENT,
  },
}
