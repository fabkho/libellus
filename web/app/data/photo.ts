import { PHOTO_MAX_BYTES, PhotoError, preparePhoto } from '#layers/chat/app/utils/photo'
import type { PhotoPreparation, PreparedPhoto } from './noteMedia'
export type { PhotoPreparation, PreparedPhoto } from './noteMedia'

// The shared photo pipeline (@fabkho/chat, app/utils/photo.ts), plus the Notes-only gallery rule and error words' codes.
// Browser code imports this module through Nuxt/Vitest. Playwright specs must not reach it statically: Node will not strip types
// under node_modules. Pure note JSON/path helpers stay in noteMedia.ts; e2e/support/metadata.ts parity-tests the metadata oracle.
export * from '#layers/chat/app/utils/photo'


/**
 * Turns a picked file into the only form this composer uploads. Gallery GIFs are refused here (the KLIPY picker is their one
 * route); the shared `PhotoError` reasons become the app's codes, never sentences. No object URL or queue job is made here.
 */
export async function prepareNotePhoto(file: Blob): Promise<PhotoPreparation> {
  if (file.type === 'image/gif') return { ok: false, error: 'photo_type' }
  try {
    const prepared = await preparePhoto(file)
    if (prepared.kind !== 'image' || prepared.blob.type !== 'image/jpeg' || !(prepared.width >= 1) || !(prepared.height >= 1) || prepared.blob.size < 1) {
      return { ok: false, error: 'photo_invalid' }
    }
    if (prepared.blob.size > PHOTO_MAX_BYTES) return { ok: false, error: 'photo_large' }
    return { ok: true, photo: { blob: prepared.blob, mime: 'image/jpeg', width: prepared.width, height: prepared.height } }
  } catch (error) {
    if (error instanceof PhotoError) {
      return { ok: false, error: error.reason === 'type' ? 'photo_type' : error.reason === 'too_large' ? 'photo_large' : 'photo_invalid' }
    }
    return { ok: false, error: 'photo_invalid' }
  }
}
