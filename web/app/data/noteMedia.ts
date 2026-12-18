/**
 * Photos and GIFs in a note (docs/plans/composer-rail.md; the database: `post_note_photo` / `post_note_gif`, the private bucket
 * `note-photo`). A **photo** is prepared by the shared chat pipeline, stored as a JPEG — `<author id>/<room id>/<client id>.jpg`,
 * at most 2 MB — and nobody but its note's viewers ever gets a signed URL. The bucket and the JSON helpers still recognise the
 * database's three mimetypes for existing rows. A **GIF** comes only from the KLIPY picker: no upload, just its `static*.klipy.com`
 * URL and size. Both notes have an empty body, ride the same send queue and offline behaviour as a voice note, and carry the
 * per-draft spoiler flag like a text note. Framework-free like every repository here.
 */

import type { BubbleMedia } from '#layers/ui/app/utils/chat/message'

// ------------------------------------------------------------------ photos

/** The bucket of a private photo note's file. */
export const NOTE_PHOTO_BUCKET = 'note-photo'

/** The types the bucket and the database's JSON helpers take (`room_messages_shape`). New picks are always prepared as JPEG. */
export const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type PhotoMime = (typeof PHOTO_MIMES)[number]

/** What a prepared photo may weigh (the shared pipeline's and the bucket's limit). */
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024

/**
 * How long a stored photo may wait in the send queue: the database sweeps an unattached upload after 6 hours, so the app gives up
 * after 4, with two hours of margin for a clock that is off. A GIF has no object and waits as long as a text note does.
 */
export const PHOTO_QUEUE_MAX_AGE_MS = 4 * 60 * 60 * 1000

/** The file extension one photo type is stored under (the database's `private.note_photo_parts` reads it back). */
export function photoExtension(mime: PhotoMime): string {
  return mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'webp'
}

/** A type the bucket takes, or null. */
export function photoMime(type: string): PhotoMime | null {
  return (PHOTO_MIMES as readonly string[]).includes(type) ? (type as PhotoMime) : null
}

/** The object of a photo note, as the database names it: `<author id>/<room id>/<client id>.<ext>`. */
export const notePhotoPath = (authorId: string, roomId: string, clientId: string, mime: PhotoMime): string => `${authorId}/${roomId}/${clientId}.${photoExtension(mime)}`

/** What a picked photo becomes before a bubble or queue job exists: stripped, scaled JPEG bytes and their shape. */
export type PreparedPhoto = { blob: Blob; mime: 'image/jpeg'; width: number; height: number }
export type PhotoPreparation = { ok: true; photo: PreparedPhoto } | { ok: false; error: 'photo_type' | 'photo_large' | 'photo_invalid' }

/** What a queue job carries of a photo (`stores/notes.ts`), or null for a job that is not shaped like one. */
export type PhotoJobMedia = { mime: PhotoMime; width: number; height: number }

/** The dimensions the database accepts for a photo. */
export function photoDimensionsOk(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1 && width <= 12000 && height <= 12000
}

/** A photo's `photo` in the database's JSON (`{path,mime,width,height}`). */
export type NotePhotoJson = { path?: string | null; mime?: string | null; width?: number | null; height?: number | null }

/** The photo of a note's JSON as the bubble draws it: no URL until the page asks for a signature (and never before a spoiler is shown). */
export function photoFromNoteJson(json: NotePhotoJson | null | undefined): BubbleMedia | null {
  const mime = photoMime(json?.mime ?? '')
  const path = json?.path
  const width = json?.width
  const height = json?.height
  if (!json || !mime || !path || !path.endsWith(`.${photoExtension(mime)}`) || typeof width !== 'number' || typeof height !== 'number' || !photoDimensionsOk(width, height)) return null
  return { kind: 'image', url: null, path, width, height, removed: false }
}

// ------------------------------------------------------------------ GIFs

/** What a GIF's URL must look like (the database's constraint, `room_messages_shape`): the provider's CDN and nothing else. */
export const GIF_URL_MAX = 500
export const GIF_URL_PATTERN = '^https://static[0-9]*\\.klipy\\.com/[A-Za-z0-9._~%/+=?&-]+$'
const GIF_URL = new RegExp(GIF_URL_PATTERN, 'u')

/** A URL the database would take (its constraint, kept honest here so a refusal never reaches the wire). */
export function gifUrlOk(url: string): boolean {
  return url.length > 0 && url.length <= GIF_URL_MAX && GIF_URL.test(url)
}

/** The dimensions the database accepts for a GIF. */
export function gifDimensionsOk(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1 && width <= 99999 && height <= 99999
}

/** A GIF's `gif` in the database's JSON (`{url,width,height}`; the public provider URL is never signed). */
export type NoteGifJson = { url?: string | null; width?: number | null; height?: number | null }

/** The GIF of a note's JSON as the bubble draws it. The veil, not this parser, decides whether the page may draw its URL. */
export function gifFromNoteJson(json: NoteGifJson | null | undefined): BubbleMedia | null {
  const url = json?.url
  const width = json?.width
  const height = json?.height
  if (!json || !gifUrlOk(url ?? '') || typeof width !== 'number' || typeof height !== 'number' || !gifDimensionsOk(width, height)) return null
  return { kind: 'gif', url, path: null, width, height, removed: false }
}
