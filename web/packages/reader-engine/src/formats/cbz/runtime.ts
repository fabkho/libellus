/**
 * Runtime boundary for CBZ page decode + composed canvas rendering.
 *
 * Production uses browser `createImageBitmap` (through R1) and OffscreenCanvas (fallback detached
 * HTMLCanvasElement). Node tests inject a deterministic bitmap/canvas seam. No DOM/markup parsing,
 * image elements, object URLs or resource fetches happen here.
 */
import { readerError } from './errors'
import { createBrowserRasterDecodeRuntime } from '../raster/decode'

export interface CbzCanvasContext {
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  drawImage(image: unknown, dx: number, dy: number, dw?: number, dh?: number): void
}

export interface CbzCanvasHandle {
  readonly canvas: OffscreenCanvas | HTMLCanvasElement
  readonly context: CbzCanvasContext
}

export interface CbzRuntime {
  createImageBitmap(blob: Blob, options: ImageBitmapOptions): Promise<ImageBitmap>
  createCanvas(width: number, height: number): CbzCanvasHandle
}

/** Default browser runtime: R1 decode seam + bounded canvas creation, no image element fallback. */
export function createBrowserCbzRuntime(): CbzRuntime {
  const decodeRuntime = createBrowserRasterDecodeRuntime()
  return {
    createImageBitmap(blob, options) {
      return decodeRuntime.createImageBitmap(blob, options)
    },
    createCanvas(width, height) {
      if (typeof OffscreenCanvas !== 'undefined') {
        try {
          const canvas = new OffscreenCanvas(width, height)
          const context = canvas.getContext('2d')
          if (context) {
            return { canvas, context: context as unknown as CbzCanvasContext }
          }
        } catch {
          /* fall through to detached canvas */
        }
      }
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (context) {
          return { canvas, context: context as unknown as CbzCanvasContext }
        }
      }
      throw readerError('unavailable', 'no-canvas')
    },
  }
}
