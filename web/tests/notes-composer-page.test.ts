import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

/**
 * The Notes chapter page's composer wiring that plain Node cannot mount (tests/notes-store.test.ts drives the store; the browser
 * flows are e2e/notes-media.spec.ts and e2e/notes-page-ref.spec.ts). Two things every send path has to share and one control
 * that must stay out of the keyboard's way:
 *
 * - text, photo and GIF all reset the audience control to what the device remembers, and clear the spoiler and reply flags;
 * - the hidden photo input is behind the visible Photo chip, so it is not a second tab stop;
 * - a veiled spoiler with a page reference keeps the base's veiled body until Show anyway.
 */
const THREAD = readFileSync(new URL('../app/pages/notes/[book]/[chapter].vue', import.meta.url), 'utf8')

const block = (name: string) => {
  const at = THREAD.indexOf(`function ${name}`)
  expect(at, name).toBeGreaterThan(-1)
  const end = THREAD.indexOf('\n}', at)
  return THREAD.slice(at, end + 2)
}

describe('the chapter composer after a send', () => {
  it('has one post-send reset shared by text, photo and GIF, and it returns to the remembered level', () => {
    const after = block('afterSend')
    expect(after).toContain('level.value = clampToOffer(store.remembered, store.publicEnabled)')
    expect(after).toContain('spoiler.value = false')
    expect(after).toContain('replyTo.value = null')
    expect(block('send')).toContain('afterSend()')
    expect(block('photoPicked')).toContain('else afterSend()')
    expect(block('pickGif')).toContain('else afterSend()')
    // No success branch clears only the spoiler/reply on its own (the bug a public media note exposed).
    expect(THREAD).not.toMatch(/else \{\n\s*spoiler\.value = false\n\s*replyTo\.value = null\n\s*\}/)
  })

  it('ignores a second GIF pick during the closing fade', () => {
    const pick = block('pickGif')
    expect(pick).toMatch(/^function pickGif\(gif: GifItem\) \{\n {2}if \(!gifOpen\.value\) return\n {2}gifOpen\.value = false\n/)
  })

  it('keeps the hidden photo input out of the tab order; the visible Photo chip is the control', () => {
    const input = /<input ref="photoInput"[^>]*>/.exec(squash(THREAD))?.[0] ?? ''
    expect(input).toContain('tabindex="-1"')
    expect(input).toContain('aria-hidden="true"')
  })
})
