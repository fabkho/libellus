/**
 * `drawBack` without Regal (regal.config.ts): a build without the shelf has no back-face renderer.
 * Returning null is deliberate: callers (`components/book/BackCover.vue`) gate the import on
 * `appConfig.regal` and show their DOM fallback (title, author, blurb, ISBN on the shelf colour)
 * when no renderer is available, so a flip never lands on an empty card. With Regal the real
 * `#layers/regal/app/utils/covers/bookFaces` is resolved instead (same renderer the Stack uses).
 */
export function drawBack(_input: unknown): HTMLCanvasElement | null {
  return null
}
