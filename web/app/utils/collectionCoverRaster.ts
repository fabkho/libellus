import {
  COLLECTION_COVER_HEIGHT,
  COLLECTION_COVER_WIDTH,
  CollectionCoverInputError,
  inspectCoverFile,
  validateCoverDimensions,
  type CollectionCoverRaster,
  type CollectionCoverType,
  type CoverRect,
} from '~/data/collectionCover'

/**
 * The browser's `CollectionCoverRaster` and picture loader: the picked picture's
 * 2:3 cut-out drawn into a 512×768 canvas, scaled down in halves so Safari's
 * coarse downsampling does not shimmer, and encoded through the canvas (which
 * drops EXIF/GPS before `stripMetadata` runs on the bytes).
 */

const FIRST_STEP_MAX = 4

function canvasSize(width: number): { width: number; height: number } {
  const w = Math.max(COLLECTION_COVER_WIDTH, Math.floor(width / 2) * 2)
  return { width: w, height: (w * 3) / 2 }
}

function canvas(width: number): HTMLCanvasElement {
  const { width: w, height: h } = canvasSize(width)
  const element = document.createElement('canvas')
  element.width = w
  element.height = h
  return element
}

function draw(target: HTMLCanvasElement, source: CanvasImageSource, rect: CoverRect) {
  const context = target.getContext('2d')
  if (!context) throw new Error('no canvas')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, target.width, target.height)
}

export function canvasCoverRaster(image: CanvasImageSource, rect: CoverRect): CollectionCoverRaster {
  const drawn = new Map<number, HTMLCanvasElement>()

  function at(): HTMLCanvasElement {
    const kept = drawn.get(COLLECTION_COVER_WIDTH)
    if (kept) return kept
    const first = canvas(Math.min(Math.max(rect.width, COLLECTION_COVER_WIDTH), COLLECTION_COVER_WIDTH * FIRST_STEP_MAX))
    const context = first.getContext('2d')
    if (!context) throw new Error('no canvas')
    // An opaque background: a transparent PNG would turn black as a JPEG.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, first.width, first.height)
    draw(first, image, rect)
    let current = first
    while (current.width > COLLECTION_COVER_WIDTH) {
      const next = canvas(Math.max(COLLECTION_COVER_WIDTH, Math.floor(current.width / 2 / 2) * 2))
      draw(next, current, { x: 0, y: 0, width: current.width, height: current.height })
      current = next
    }
    drawn.set(COLLECTION_COVER_WIDTH, current)
    return current
  }

  return {
    encode(type: CollectionCoverType, quality: number) {
      const target = at()
      return new Promise<Blob>((resolve, reject) =>
        target.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encoding failed'))), type, quality),
      )
    },
  }
}

export const COLLECTION_COVER_OUTPUT = { width: COLLECTION_COVER_WIDTH, height: COLLECTION_COVER_HEIGHT }

/** Decodes a picked file into an upright picture the canvas can draw; validates type, bytes and size first. */
export async function loadCoverPicture(file: Blob): Promise<HTMLImageElement> {
  const problem = await inspectCoverFile(file)
  if (problem) throw new CollectionCoverInputError(problem)
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      const sizeProblem = validateCoverDimensions({ width: image.naturalWidth, height: image.naturalHeight })
      if (sizeProblem) {
        URL.revokeObjectURL(url)
        reject(new CollectionCoverInputError(sizeProblem))
        return
      }
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new CollectionCoverInputError('unreadable'))
    }
    image.src = url
  })
}
