/**
 * `@libellus/reader-engine/zip` — bounded ZIP central-directory probe and resource adapter.
 *
 * Lazy format subpath: no app, Vue, Foliate or prose-reader imports. Provides the shared
 * `ZipResource` for F1 CBZ and future F3 FXL preflight/loaders; story/OPF/image-codec policy is
 * owned by those format adapters.
 */
export { parseZipArchive } from './archive'
export type { ParseZipOptions, ZipArchive, ZipCompressionMethod, ZipEntry } from './archive'
export { classifyZipContainer, classifyZipInput, isImageZipPath } from './classify'
export type { ZipClassification, ZipClassifyOptions, ZipContainerKind } from './classify'
export { crc32, crc32Finish, crc32Update } from './crc'
export { isAbortError, isReaderError, readerError } from './errors'
export {
  DEFAULT_ZIP_LIMITS,
  ZIP_EPUB_MIMETYPE_MAX_BYTES,
  ZIP_MAX_CENTRAL_DIRECTORY_BYTES,
  ZIP_MAX_COMPRESSION_RATIO,
  ZIP_MAX_ENTRIES,
  ZIP_MAX_ENTRY_BYTES,
  ZIP_MAX_PATH_BYTES,
  ZIP_MAX_TOTAL_READ_BYTES,
  ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES,
  ZIP_READ_CHUNK_BYTES,
  resolveZipLimits,
} from './limits'
export type { ZipLimits } from './limits'
export { canonicalizeZipPath, decodeZipName } from './paths'
export type { CanonicalZipPath } from './paths'
export { createZipResource } from './resource'
export type {
  ZipEntryStreamStats,
  ZipOpenOptions,
  ZipReadOptions,
  ZipReadStats,
  ZipResource,
} from './resource'
