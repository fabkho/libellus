/**
 * `@libellus/reader-engine/cbz` — lazy CBZ format adapter (F1).
 *
 * Uses the shared R2 bounded ZIP resource and R1 raster probe/decode/natural-sort pipeline.
 * Never imported from the package root; no Vue/Nuxt/app/store imports.
 */
import type { FormatAdapter, LocalBytes } from '../../types'
import { createCbzAdapter } from './adapter'

export const cbzAdapter: FormatAdapter<LocalBytes> = createCbzAdapter()

export { CBZ_MAX_PAGES, CBZ_ORDER_VERSION } from './limits'
export type { CbzLimitOverrides, CbzLimits } from './limits'
export type { CbzCanvasContext, CbzCanvasHandle, CbzRuntime } from './runtime'

export default cbzAdapter
