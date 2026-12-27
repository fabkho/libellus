/**
 * Shared reader-engine contracts (types only; no runtime imports).
 *
 * V1 scope is PDF core, CBZ and loose images. Fixed-layout EPUB and CBR/CB7/CBT are
 * deferred: they get no types or adapters here until qualified. Future format implementations
 * add subpath modules (`./pdf`, `./raster`, `./zip`, ...) without changing this base contract.
 *
 * Pure stable page coordinates are the only page model in V1 (no panel map, player or detector);
 * they are the anchor a future V2 panel feature can use.
 */
import type {
  FitMode,
  Matrix,
  PageGeometry,
  ReadingDirection,
  Rotation,
  Spread,
  SpreadLayout,
  SpreadOptions,
  ViewportGeometry,
  ViewportRequest,
} from './geometry'
import type { ReaderLimits } from './limits'

export type {
  FitMode,
  Matrix,
  PageGeometry,
  ReadingDirection,
  Rotation,
  Spread,
  SpreadLayout,
  SpreadOptions,
  ViewportGeometry,
  ViewportRequest,
}
export type { ReaderLimits }

// ---------------------------------------------------------------------------
// Stable errors / refusals (safe to cross boundaries; never forward raw parser strings)
// ---------------------------------------------------------------------------

export type ReaderErrorCode =
  | 'unsupported'
  | 'protected'
  | 'corrupt'
  | 'too_large'
  | 'no_storage'
  | 'canceled'
  | 'unavailable'
  | 'busy'
  | 'lease_lost'
  | 'incomplete_copy'
  | 'render_failed'
  | 'bad_range'
  | 'timed_out'
  | 'conflict'
  | 'storage_unavailable'

export interface ReaderError extends Error {
  readonly name: 'ReaderError'
  readonly code: ReaderErrorCode
  /** Internal diagnostic detail only; never show raw parser output or send it to a host. */
  readonly detail?: string
}

export type ReaderResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ReaderError }

/** A typed refusal before any product state is published. */
export interface Refusal {
  readonly ok: false
  readonly error: ReaderError
}

// ---------------------------------------------------------------------------
// Local inputs (bounded range reads only; adapters never own OPFS paths/leases/records)
// ---------------------------------------------------------------------------

export interface LocalBytes {
  readonly size: number
  /**
   * Read exactly [start, end) without loading the whole volume.
   * Rejects with typed `bad_range`, `canceled` or `unavailable`; callers cap the slice length.
   */
  slice(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>
}

/** Opaque per-image handle for loose image sets; never a member id or persistent filesystem permission. */
export type SourcePageHandle = string

export interface LocalSourceImage {
  readonly handle: SourcePageHandle
  readonly bytes: LocalBytes
  /** Local filename hint for ordering/preview only; never persisted or sent to diagnostics/network. */
  readonly nameHint?: string
}

/** File-set input for loose images: explicit ordered-or-reorderable batch of opaque page handles. */
export interface LocalImageSet {
  readonly kind: 'image-set'
  readonly images: readonly LocalSourceImage[]
}

export type LocalInput = LocalBytes | LocalImageSet

// ---------------------------------------------------------------------------
// Document inspection / manifest / adapter
// ---------------------------------------------------------------------------

/** V1 formats only. Future qualified formats extend this union in their own task. */
export type ComicFormat = 'pdf' | 'cbz' | 'images'

export interface SourceRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Bounded bibliographic metadata (no HTML, no panel data, no remote payloads). */
export interface ComicMetadata {
  readonly title?: string
  readonly series?: string
  readonly number?: string
  readonly writers?: readonly string[]
  readonly creators?: readonly string[]
  readonly publisher?: string
  readonly language?: string
  /** Plain text only; UI must not render it as HTML. */
  readonly description?: string
}

export interface DocumentPage {
  readonly ordinal: number
  readonly label?: string
  /** Upright source dimensions at scale 1 when cheaply known; omitted when lazy. */
  readonly width?: number
  readonly height?: number
  readonly intrinsicRotation?: Rotation
  /** Present only for file-set inputs; opaque handle into the supplied `LocalImageSet`. */
  readonly handle?: SourcePageHandle
}

/** Bounded document bookmark/outline entry (PDF); labels are plain text and pages are zero-based ordinals. */
export interface DocumentOutlineItem {
  readonly label: string
  readonly page: number
  readonly depth: number
}

export interface DocumentHints {
  /** Direction from trustworthy authored metadata; null/undefined = unknown (caller defaults LTR). */
  readonly direction?: ReadingDirection | null
  /** Zero-based tagged cover ordinal when the format identifies one. */
  readonly coverPage?: number
  /** Optional pairing/offset hint; member override always wins. */
  readonly pairing?: 'cover' | 'offset'
  readonly coverOffset?: 0 | 1
  /** Zero-based ordinals known to be wide; keep whole on their own spread. */
  readonly widePages?: readonly number[]
}

export interface DocumentManifest {
  readonly version: 1
  readonly format: ComicFormat
  /** Logical page-order version; part of exact copy identity and changed only with ordering semantics. */
  readonly orderVersion: number
  readonly pageCount: number
  /** Optional bounded descriptors; when present, every ordinal 0..pageCount-1 appears once in order. */
  readonly pages?: readonly DocumentPage[]
  readonly hints: DocumentHints
  readonly metadata: ComicMetadata
}

/** Same-origin, app-supplied PDF ancillary directories; never content-provided URLs (S0/B1). */
export interface PdfAssetLocations {
  readonly cMapUrl: string
  readonly standardFontDataUrl: string
  readonly iccUrl?: string
  readonly wasmUrl?: string
}

export interface DocumentAssetLocations {
  readonly pdf?: PdfAssetLocations
}

/** Bounded range-read accounting reported by range-based adapters (S0). */
export interface RangeStats {
  requests: number
  bytesRequested: number
  bytesReturned: number
  inFlightPeak: number
  maxRequestBytes: number
  aborted: boolean
  errors: number
}

export interface AdapterContext {
  /** Resolved limits (`resolveReaderLimits()`); adapters refuse before exceeding them. */
  readonly limits: ReaderLimits
  readonly signal?: AbortSignal
  readonly assets?: DocumentAssetLocations
  readonly onRange?: (stats: RangeStats) => void
}

export interface FormatAdapter<TInput extends LocalInput = LocalInput> {
  readonly format: ComicFormat
  /** Structural detection/classification; never trust a filename or extension alone. */
  detect?(input: TInput, context: AdapterContext): Promise<boolean> | boolean
  /** Bounded inspection returning a versioned manifest; refuses encrypted/corrupt/oversized input. */
  inspect(input: TInput, context: AdapterContext): Promise<DocumentManifest>
  /** Open a bounded page source over the same local bytes; caller closes it on teardown. */
  open(input: TInput, manifest: DocumentManifest, context: AdapterContext): Promise<PageDocument>
}

// ---------------------------------------------------------------------------
// Page rendering: lease with explicit cancel/release; generation ignores stale results
// ---------------------------------------------------------------------------

export type RenderSurfaceKind = 'canvas' | 'bitmap' | 'blob'

export interface RenderSurface {
  readonly kind: RenderSurfaceKind
  readonly width: number
  readonly height: number
  readonly canvas?: OffscreenCanvas | HTMLCanvasElement
  readonly bitmap?: ImageBitmap
  readonly blob?: Blob
}

export interface PageRenderRequest {
  readonly viewport: ViewportGeometry
  /** Optional visible source region for bounded re-raster after zoom settles. */
  readonly visibleSource?: SourceRect
  /** Viewport generation; results from older generations are stale and must be released, not shown. */
  readonly generation?: number
  readonly maxCanvasSide?: number
  readonly maxCanvasPixels?: number
  /** Backing-byte cap for the returned surface (e.g. width * height * 4 for canvases). */
  readonly maxSurfaceBytes?: number
}

export interface PageRenderLease {
  readonly page: number
  readonly width: number
  readonly height: number
  readonly pixelWidth: number
  readonly pixelHeight: number
  readonly transform: Matrix
  readonly surface: RenderSurface
  readonly generation?: number
  /** Idempotent: releases canvas backing store and page resources. */
  release(): void | Promise<void>
  /** Idempotent: cancels in-flight work and releases any partial output. */
  cancel(): void | Promise<void>
}

export interface PageTextItem {
  /** Plain text run; never raw document HTML. */
  readonly text: string
  /** Upright source coordinates (top-left origin, y down, scale 1). */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface PageTextLayer {
  readonly page: number
  readonly sourceBounds: SourceRect
  readonly items: readonly PageTextItem[]
  readonly text: string
  release(): void | Promise<void>
}

export interface PageDocument {
  readonly manifest: DocumentManifest
  pageCount(): number
  describePage(ordinal: number, signal?: AbortSignal): Promise<PageGeometry>
  preparePage(ordinal: number, request: PageRenderRequest, signal?: AbortSignal): Promise<PageRenderLease>
  /** Optional bounded visible text layer (PDF); omitted/refused for scans and image formats. */
  prepareText?(ordinal: number, visibleSource: SourceRect, signal?: AbortSignal): Promise<PageTextLayer | null>
  /** Optional bounded document outline/bookmarks (PDF); missing/failed resolves to an empty list. */
  outline?(signal?: AbortSignal): Promise<readonly DocumentOutlineItem[]>
  /** Idempotent teardown: cancels tasks, releases leases/resources and terminates workers. */
  close(): Promise<void>
}

// ---------------------------------------------------------------------------
// Staging, exact identity and stored manifest concepts (engine side; D1 owns OPFS/records)
// ---------------------------------------------------------------------------

export interface StagingLease {
  readonly ownerId: string
  readonly epoch: number
  readonly heartbeatAt?: number
}

/** Format-neutral staged job descriptor (S1): app/D1 owns member namespace, paths and lease tx. */
export interface StagedJob {
  readonly version: 1
  readonly jobId: string
  readonly format: ComicFormat
  readonly expectedBytes: number
  readonly writtenBytes: number
  readonly createdAt: number
  readonly lease: StagingLease
}

/** Exact local copy identity: full incremental SHA-256 + size + logical ordering version. Local only. */
export interface CopyIdentity {
  readonly version: 1
  readonly sha256: string
  readonly size: number
  readonly orderVersion: number
}

export interface StagedManifest {
  readonly version: 1
  readonly identity: CopyIdentity
  readonly manifest: DocumentManifest
  readonly stagedAt: number
}

export interface StagingEstimate {
  readonly quotaBytes: number
  readonly usageBytes: number
  readonly fileBytes: number
  readonly oldCopyBytes?: number
}

// ---------------------------------------------------------------------------
// Readiness / offline states (missing copy, missing code/assets and cold offline are distinct)
// ---------------------------------------------------------------------------

export type OfflineState =
  | 'ready'
  | 'cold_offline'
  | 'missing_copy'
  | 'missing_assets'
  | 'storage_unavailable'
  | 'update_required'
  | 'corrupt'
  | 'unsupported'

export interface ReaderReadiness {
  readonly state: OfflineState
  readonly copyPresent: boolean
  readonly offlineReady: boolean
  /** Same-origin asset paths or group ids missing when state is `missing_assets`. */
  readonly missingAssets?: readonly string[]
}
