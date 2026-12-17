/**
 * Photos and GIFs in a note (docs/plans/composer-rail.md; the database: `post_note_photo` / `post_note_gif`, the private bucket
 * `note-photo`). A **photo** is hers alone's file, stored like a voice note's sound — `<author id>/<room id>/<client id>.<jpg|png|webp>`
 * in the private bucket `note-photo`, 5 MB, `image/jpeg|image/png|image/webp` — and nobody but its note's viewers ever get a signed URL
 * of it. A **GIF** is no upload at all: the picker's provider (`supabase/functions/klipy-gif`, `data/klipy.ts`) gives a
 * `static*.klipy.com` URL and its size, and the database constrains the column to exactly that. Both notes have an empty body
 * (the picture is the note), ride the same send queue and offline behaviour as a voice note (`stores/notes.ts`), and carry the
 * per-draft spoiler flag like a text note. Framework-free like every repository here.
 */

import type { BubbleMedia } from '#layers/ui/app/utils/chat/message'

// ------------------------------------------------------------------ photos

/** The bucket of a private photo note's file. */
export const NOTE_PHOTO_BUCKET = 'note-photo'

/** The types the bucket and the picker take (the database's list, `room_messages_shape`). */
export const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type PhotoMime = (typeof PHOTO_MIMES)[number]

/** What a photo may weigh (the bucket's limit, checked before anything leaves the device). */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024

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

/** What a photo is once prepared for sending: its bytes (held in memory until the object is stored) and the shape the note carries. */
export type PreparedPhoto = { blob: Blob; mime: PhotoMime; width: number; height: number }

/** What a queue job carries of a photo (`stores/notes.ts`), or null for a job that is not shaped like one. */
export type PhotoJobMedia = { mime: PhotoMime; width: number; height: number }

/** A photo's `photo` in the database's JSON (camelCase; every viewer's answer has it, the path is signed, never a URL). */
export type NotePhotoJson = { path?: string | null; mime?: string | null; width?: number | null; height?: number | null }

/** The photo of a note's JSON as the bubble draws it: no URL, never one before it is asked for (and never before a spoiler is shown). */
export function photoFromNoteJson(json: NotePhotoJson | null | undefined): BubbleMedia | null {
  const mime = photoMime(json?.mime ?? '')
  const path = json?.path
  if (!json || !mime || !path) return null
  return { kind: 'image', url: null, path, width: Number(json.width ?? 0) || 1, height: Number(json.height ?? 0) || 1, removed: false }
}

// ------------------------------------------------------------------ GIFs

/** What a GIF's URL must look like (the database's constraint, `room_messages_shape`): the provider's CDN and nothing else. */
export const GIF_URL_MAX = 500
const GIF_URL = /^https:\/\/static[0-9]*\.klipy\.com\/\S+$/u

/** A URL the database would take (its constraint, kept honest here so a refusal never reaches the wire). */
export function gifUrlOk(url: string): boolean {
  return url.length > 0 && url.length <= GIF_URL_MAX && GIF_URL.test(url)
}

/** A GIF's `gif` in the database's JSON (the URL is the provider's public CDN one; nothing of it is signed or private). */
export type NoteGifJson = { url?: string | null; width?: number | null; height?: number | null }

/** The GIF of a note's JSON as the bubble draws it: the CDN URL is the bubble's at once (it is public, unlike a photo). */
export function gifFromNoteJson(json: NoteGifJson | null | undefined): BubbleMedia | null {
  const url = json?.url
  if (!json || !gifUrlOk(url ?? '')) return null
  return { kind: 'gif', url, path: null, width: Number(json.width ?? 0) || 1, height: Number(json.height ?? 0) || 1, removed: false }
}
