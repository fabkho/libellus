#!/usr/bin/env node
/**
 * Regenerate small synthetic raster fixtures for the R1 raster pipeline tests.
 *
 * Requires ImageMagick 7 (`magick`) and `cwebp` on PATH. All fixtures are generated
 * deterministic tiny images with no personal content or network access.
 *
 *   node fixtures/make-raster-fixtures.mjs
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'raster')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'libellus-raster-'))
fs.mkdirSync(OUT, { recursive: true })

function magick(args) {
  execFileSync('magick', args, { stdio: 'pipe' })
}

function put(name, bytes) {
  fs.writeFileSync(path.join(OUT, name), Buffer.from(bytes))
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function u32be(value) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
}

function pngChunk(type, data) {
  const typeBytes = [...Buffer.from(type, 'ascii')]
  const body = [...typeBytes, ...data]
  return [...u32be(data.length), ...body, ...u32be(crc32(body))]
}

function png(width, height, extraChunks = []) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdr = [...u32be(width), ...u32be(height), 8, 2, 0, 0, 0] // 8-bit RGB
  return [...signature, ...pngChunk('IHDR', ihdr), ...extraChunks.flat()]
}

const basePng = path.join(TMP, 'tiny.png')
magick(['-size', '3x2', "xc:#ff0000", '-fill', '#00ff00', '-draw', 'point 1,0', `PNG24:${basePng}`])
magick(['-size', '3x2', "xc:#ff0000", '-fill', '#00ff00', '-draw', 'point 1,0', path.join(OUT, 'tiny.jpg')])
magick(['-size', '3x2', "xc:#ff0000", '-fill', '#00ff00', '-draw', 'point 1,0', `PNG24:${path.join(OUT, 'tiny.png')}`])
execFileSync('cwebp', ['-quiet', basePng, '-o', path.join(OUT, 'tiny.webp')], { stdio: 'pipe' })
execFileSync('cwebp', ['-quiet', '-lossless', basePng, '-o', path.join(OUT, 'lossless.webp')], { stdio: 'pipe' })

// Animated WebP (2 frames) and GIF are unsupported.
magick(['-size', '2x2', 'xc:red', '-size', '2x2', 'xc:blue', '-loop', '0', path.join(OUT, 'animated.webp')])
magick(['-size', '1x1', 'xc:white', path.join(OUT, 'gif.gif')])

put(
  'vector.svg',
  '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>\n',
)
put('markup.html', '<!doctype html><img src="x" onerror="alert(1)"><p>not an image</p>\n')
put('image.avif', [0, 0, 0, 0x1c, ...Buffer.from('ftypavif', 'ascii'), 0, 0, 0, 0, ...Buffer.from('avifmif1', 'ascii')])

// JPEG with EXIF orientation 6 (rotate 90 CW); source is 4x2 so upright is 2x4.
const orientedBase = path.join(TMP, 'oriented.jpg')
magick(['-size', '4x2', "xc:#336699", orientedBase])
const orientedJpeg = fs.readFileSync(orientedBase)
const tiff = [
  0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // II, 42, IFD0 at 8
  0x01, 0x00, // one entry
  0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, // Orientation SHORT 6
  0x00, 0x00, 0x00, 0x00, // next IFD
]
const app1Payload = [...Buffer.from('Exif\0\0', 'ascii'), ...tiff]
const app1Length = app1Payload.length + 2
const exifSegment = [0xff, 0xe1, (app1Length >> 8) & 0xff, app1Length & 0xff, ...app1Payload]
put('oriented-6.jpg', [...orientedJpeg.subarray(0, 2), ...exifSegment, ...orientedJpeg.subarray(2)])

// Truncated copies (header may be valid, terminator/scan missing).
const tinyJpeg = fs.readFileSync(path.join(OUT, 'tiny.jpg'))
const tinyPngBytes = fs.readFileSync(path.join(OUT, 'tiny.png'))
const tinyWebp = fs.readFileSync(path.join(OUT, 'tiny.webp'))
put('truncated.jpg', tinyJpeg.subarray(0, tinyJpeg.length - 20))
put('truncated.png', tinyPngBytes.subarray(0, tinyPngBytes.length - 8))
put('truncated.webp', tinyWebp.subarray(0, tinyWebp.length - 10))

// Header-valid but over area/side limits (small files, large declared dimensions).
put('oversized.png', png(9000, 9000))
put('animated.png', png(2, 2, [pngChunk('acTL', [...u32be(1), ...u32be(0)])]))
put('bad-crc.png', [...png(3, 2).slice(0, -4), 0, 0, 0, 0])

// Baseline JPEG SOF0 declaring 12000x12000.
const sofPayload = [8, 0x2e, 0xee, 0x2e, 0xee, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
const sofLength = sofPayload.length + 2
put('oversized.jpg', [0xff, 0xd8, 0xff, 0xc0, (sofLength >> 8) & 0xff, sofLength & 0xff, ...sofPayload])

// Extended WebP VP8X declaring 9000x9000 canvas.
const vp8xData = [0, 0, 0, 0, 0x27, 0x23, 0x00, 0x27, 0x23, 0x00]
const webpBody = [
  ...Buffer.from('WEBP', 'ascii'),
  ...Buffer.from('VP8X', 'ascii'),
  ...Buffer.from(u32le(vp8xData.length)),
  ...vp8xData,
]
put('oversized.webp', [...Buffer.from('RIFF', 'ascii'), ...Buffer.from(u32le(webpBody.length)), ...webpBody])

function u32le(value) {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]
}

put('not-raster.bin', [0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77])

fs.rmSync(TMP, { recursive: true, force: true })
console.log(`wrote raster fixtures to ${OUT}`)
