import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PHOTO_MAX_BYTES as SHARED_PHOTO_MAX_BYTES, PhotoError } from '#layers/chat/app/utils/photo'
import {
  GIF_URL_MAX,
  GIF_URL_PATTERN,
  PHOTO_MAX_BYTES,
  PHOTO_MIMES,
  PHOTO_QUEUE_MAX_AGE_MS,
  gifFromNoteJson,
  gifUrlOk,
  notePhotoPath,
  photoFromNoteJson,
} from '@/data/noteMedia'
import { prepareNotePhoto } from '@/data/photo'
import { mapNotePhotoStorageError } from '@/data/notes'

const preparePhotoMock = vi.hoisted(() => vi.fn())
vi.mock('#layers/chat/app/utils/photo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#layers/chat/app/utils/photo')>()
  return { ...actual, preparePhoto: preparePhotoMock }
})

const picked = (type = 'image/png') => new Blob(['original'], { type })
const jpeg = (width = 1600, height = 1200) => ({ blob: new Blob(['prepared jpeg'], { type: 'image/jpeg' }), width, height, kind: 'image' as const })

beforeEach(() => {
  preparePhotoMock.mockReset()
})

describe('preparing a Notes photo with the shared pipeline', () => {
  it('uses the shared 2 MB limit and keeps the database’s three-mime helpers', () => {
    expect(PHOTO_MAX_BYTES).toBe(SHARED_PHOTO_MAX_BYTES)
    expect(PHOTO_MAX_BYTES).toBe(2 * 1024 * 1024)
    expect(PHOTO_MIMES).toEqual(['image/jpeg', 'image/png', 'image/webp'])
    expect(notePhotoPath('a', 'r', 'c', 'image/jpeg')).toBe('a/r/c.jpg')
    expect(notePhotoPath('a', 'r', 'c', 'image/png')).toBe('a/r/c.png')
    expect(notePhotoPath('a', 'r', 'c', 'image/webp')).toBe('a/r/c.webp')
    expect(PHOTO_QUEUE_MAX_AGE_MS).toBe(4 * 60 * 60 * 1000)
  })

  it('rejects a picked GIF as photo_type without calling the gallery pipeline', async () => {
    expect(await prepareNotePhoto(picked('image/gif'))).toEqual({ ok: false, error: 'photo_type' })
    expect(preparePhotoMock).not.toHaveBeenCalled()
  })

  it.each([
    ['type', 'photo_type'],
    ['too_large', 'photo_large'],
    ['unreadable', 'photo_invalid'],
  ] as const)('maps shared PhotoError(%s) to %s', async (reason, code) => {
    preparePhotoMock.mockImplementation(() => { throw new PhotoError(reason) })
    expect(await prepareNotePhoto(picked())).toEqual({ ok: false, error: code })
  })

  it('maps an unexpected decoder failure to photo_invalid', async () => {
    preparePhotoMock.mockImplementation(() => { throw new Error('decoder failed') })
    expect(await prepareNotePhoto(picked())).toEqual({ ok: false, error: 'photo_invalid' })
  })

  it('returns only the prepared JPEG and its dimensions, never the original file', async () => {
    const file = picked()
    const prepared = jpeg()
    preparePhotoMock.mockResolvedValue(prepared)
    const result = await prepareNotePhoto(file)
    expect(preparePhotoMock).toHaveBeenCalledWith(file)
    expect(result).toEqual({ ok: true, photo: { blob: prepared.blob, mime: 'image/jpeg', width: 1600, height: 1200 } })
    expect(result.ok && result.photo.blob).toBe(prepared.blob)
    expect(result.ok && result.photo.blob).not.toBe(file)
  })

  it('refuses a non-JPEG answer, invalid dimensions and a prepared file over 2 MB', async () => {
    preparePhotoMock.mockResolvedValueOnce({ ...jpeg(), kind: 'gif' })
    expect(await prepareNotePhoto(picked())).toEqual({ ok: false, error: 'photo_invalid' })
    preparePhotoMock.mockResolvedValueOnce(jpeg(0, 1200))
    expect(await prepareNotePhoto(picked())).toEqual({ ok: false, error: 'photo_invalid' })
    preparePhotoMock.mockResolvedValueOnce({ ...jpeg(), blob: new Blob([new Uint8Array(PHOTO_MAX_BYTES + 1)], { type: 'image/jpeg' }) })
    expect(await prepareNotePhoto(picked())).toEqual({ ok: false, error: 'photo_large' })
  })
})

describe('mapping a Storage refusal for a photo', () => {
  it('keeps network and transient failures retryable, and refuses a wrong type or size permanently', () => {
    expect(mapNotePhotoStorageError({ name: 'StorageUnknownError', message: 'fetch failed' })).toBe('offline')
    expect(mapNotePhotoStorageError({ statusCode: 503, message: 'Service Unavailable' })).toBe('unknown')
    expect(mapNotePhotoStorageError({ statusCode: 413, message: 'The object exceeded the maximum allowed size' })).toBe('photo_too_large')
    expect(mapNotePhotoStorageError({ message: 'mime type image/gif is not supported' })).toBe('photo_invalid')
    expect(mapNotePhotoStorageError({ statusCode: '403', message: 'new row violates row-level security policy' })).toBe('not_found')
  })
})

describe('the database’s media shapes', () => {
  it('keeps the GIF URL regex byte-for-byte equal to the migration', () => {
    const migration = readFileSync(new URL('../../supabase/migrations/20261217010000_notes_photo_gif.sql', import.meta.url), 'utf8')
    expect(migration).toContain(GIF_URL_PATTERN)
    expect(GIF_URL_PATTERN).toBe('^https://static[0-9]*\\.klipy\\.com/[A-Za-z0-9._~%/+=?&-]+$')
  })

  it('accepts and refuses the same GIF URLs as the backend cases', () => {
    for (const url of [
      'https://static.klipy.com/media/x.webp',
      'https://static12.klipy.com/a/b+c.webp?q=1&r=2',
      `https://static.klipy.com/${'x'.repeat(GIF_URL_MAX - 'https://static.klipy.com/'.length)}`,
    ]) expect(gifUrlOk(url), url).toBe(true)
    for (const url of [
      '',
      'http://static.klipy.com/x.webp',
      'https://evil.com/x.webp',
      'https://static.klipy.com.evil.com/x.webp',
      'https://static.klipy.com/a b.webp',
      'https://static.klipy.com/<x>.webp',
      `https://static.klipy.com/${'x'.repeat(GIF_URL_MAX)}`,
    ]) expect(gifUrlOk(url), url).toBe(false)
  })

  it('reads photo JSON with its path, mime and dimensions, and keeps its URL null until signing', () => {
    expect(photoFromNoteJson({ path: 'a/r/c.jpg', mime: 'image/jpeg', width: 1600, height: 1200 })).toEqual({
      kind: 'image', url: null, path: 'a/r/c.jpg', width: 1600, height: 1200, removed: false,
    })
    expect(photoFromNoteJson({ path: 'a/r/c.png', mime: 'image/png', width: 800, height: 600 })).toMatchObject({ kind: 'image', url: null })
    for (const json of [
      null,
      { path: 'a/r/c.png', mime: 'image/jpeg', width: 800, height: 600 },
      { path: 'a/r/c.jpg', mime: 'image/gif', width: 800, height: 600 },
      { path: 'a/r/c.jpg', mime: 'image/jpeg', width: 0, height: 600 },
      { path: 'a/r/c.jpg', mime: 'image/jpeg', width: 800 },
    ]) expect(photoFromNoteJson(json)).toBeNull()
  })

  it('reads GIF JSON only with a provider URL and the database’s dimensions', () => {
    const url = 'https://static2.klipy.com/a/b+c.webp?q=1&r=2'
    expect(gifFromNoteJson({ url, width: 480, height: 360 })).toEqual({ kind: 'gif', url, path: null, width: 480, height: 360, removed: false })
    for (const json of [
      null,
      { url: 'https://evil.com/x.webp', width: 480, height: 360 },
      { url, width: 0, height: 360 },
      { url, width: 100000, height: 360 },
      { url, width: 480 },
    ]) expect(gifFromNoteJson(json)).toBeNull()
  })
})
