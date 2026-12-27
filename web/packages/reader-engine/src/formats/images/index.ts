/**
 * `@libellus/reader-engine/images` — loose image-set / ordered folder-volume adapter (F2).
 *
 * Import lazily: no container parsing, OPFS, UI, Book, locale or remote-fetch code lives here.
 */
export {
  createImageSetAdapter,
  createImageSetCover,
  imageSetAdapter,
  type ImageSetAdapterOptions,
  type ImageSetCanvas,
  type ImageSetCanvasFactory,
  type ImageSetCoverOptions,
} from './adapter'
export {
  DEFAULT_IMAGE_SET_LIMITS,
  IMAGE_SET_MAX_IMAGES,
  IMAGE_SET_MAX_TOTAL_BYTES,
  IMAGE_SET_ORDER_VERSION,
  resolveImageSetLimits,
  type ImageSetLimits,
} from './limits'
export {
  assertImageSetError,
  orderImageSet,
  orderImageSetEntries,
  orderedImageSetHandles,
  validateImageSetEntries,
  type ImageSetOrderHandles,
  type ImageSetOrderMode,
  type ImageSetOrderSpec,
  type ValidatedImageSetEntry,
} from './order'
export {
  imageSetOrderFrame,
  orderedImageHandles,
  type ImageSetDigestError,
} from './digest'
export type { RasterCover } from '../raster/cover'
