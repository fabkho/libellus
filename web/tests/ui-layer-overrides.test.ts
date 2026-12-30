import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { layerOverrides } from '@fabkho/ui/testing/overrides.mjs'

/**
 * Nuxt gives this app's files priority over the shared UI base's (ui.config.ts): `app/components/ui/Cover.vue`
 * would override `UiCover` and the base's copy never loads. Wanted only for a file that does something the
 * base cannot, and the base is told what it would need; any other app component/composable/util named
 * like one of the base's fails this test (the base logs the same list in dev). Add here only on purpose,
 * remove when the app's copy goes. Since fabkho/ui v0.6.0 the list is empty: the copying files are gone.
 */
const INTENDED: string[] = []

describe('what the app replaces of the shared UI base', () => {
  it('is the intended list and nothing else', () => {
    // The installed package by default; `UI_LAYER=/path/to/ui` checks a local checkout instead.
    const found = layerOverrides({ app: fileURLToPath(new URL('../app', import.meta.url)), layer: process.env.UI_LAYER })
    expect([...new Set(found.map((o) => o.outer))].sort()).toEqual([...INTENDED].sort())
  })
})
