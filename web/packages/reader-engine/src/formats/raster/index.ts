/**
 * `@libellus/reader-engine/raster` — shared bounded raster pipeline for comic pages and covers.
 *
 * Deliberately format-agnostic: no container parsing (ZIP/CBZ), storage/OPFS, app UI, Book store or
 * remote fetch. Consumers (CBZ, loose images, reader/local storage) import this subpath lazily.
 */
export { isRasterError, mapRasterFailure, rasterError } from './errors'
export * from './limits'
export * from './sort'
export * from './probe'
export * from './decode'
export * from './cover'
export type { ReaderError, ReaderErrorCode } from '../../types'
