/**
 * The Edge Function's KLIPY copy stays equal to the chat layer's (supabase/functions/_shared/klipy.ts
 * is copied from `@fabkho/chat/app/utils/klipy.ts`: Deno cannot import the app's pinned package, and
 * the function must parse KLIPY's answers exactly as the picker's client does). The constants are
 * compared directly, the parsing on the same bodies — a copy that drifts fails here, not in a member's
 * picker. What the server must NOT have is asserted too: no client half (createKlipy), no public key
 * in a path helper, no customer_id, no share ping.
 */
import { describe, expect, it } from 'vitest'
import * as layer from '#layers/chat/app/utils/klipy'
import * as shared from '../../supabase/functions/_shared/klipy'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

const rendition = (url: string, width: unknown, height: unknown) => ({ url, width, height })

/** A KLIPY answer body, with the shapes the parsing has to survive. */
const gif = (slug: unknown, file: unknown) => ({ slug, file })
const body = (data: unknown, current_page: unknown = 1, has_next: unknown = false) => ({ result: true, data: { data, current_page, has_next } })

const FULL = gif('a-slug', {
  xs: { webp: rendition('https://static.klipy.com/a-xs.webp', 100, 80) },
  sm: { webp: rendition('https://static.klipy.com/a-sm.webp', 200, 160) },
  md: { webp: rendition('https://static.klipy.com/a-md.webp', 480, 384) },
  hd: { webp: rendition('https://static.klipy.com/a-hd.webp', 640, 512) },
})
const OFF_HOST = gif('off-host', { sm: { webp: rendition('https://evil.com/a.webp', 200, 160) }, md: { webp: rendition('https://static.klipy.com/a-md.webp', 480, 384) } })
const NO_WEBP = gif('no-webp', { sm: { gif: rendition('https://static.klipy.com/a.gif', 200, 160) } })
const STRING_SIZES = gif('string-sizes', { sm: { webp: rendition('https://static3.klipy.com/s.webp', '240', '180') } })

describe('the shared KLIPY copy', () => {
  it('keeps the constants equal to the layer\'s', () => {
    expect(shared.CONTENT_FILTER).toBe(layer.CONTENT_FILTER)
    expect(shared.CONTENT_FILTER).toBe('high')
    expect(shared.PAGE_SIZE).toBe(layer.PAGE_SIZE)
    expect(shared.MAX_QUERY).toBe(layer.MAX_QUERY)
    expect(String(shared.KLIPY_MEDIA_HOST)).toBe(String(layer.KLIPY_MEDIA_HOST))
  })

  it('accepts and refuses the same media hosts', () => {
    for (const url of [
      'https://static.klipy.com/a.webp',
      'https://static12.klipy.com/a/b.webp?q=1',
      'https://static.klipy.com.evil.com/a.webp',
      'http://static.klipy.com/a.webp',
      'https://media.klipy.com/a.webp',
    ]) {
      expect(shared.KLIPY_MEDIA_HOST.test(url), url).toBe(layer.KLIPY_MEDIA_HOST.test(url))
    }
  })

  it('parses one GIF exactly as the layer does', () => {
    for (const raw of [FULL, OFF_HOST, NO_WEBP, STRING_SIZES, gif('', {}), gif(null, null), null, 42, { slug: 'no-file' }]) {
      expect(shared.toGif(raw)).toEqual(layer.toGif(raw))
    }
    expect(shared.toGif(FULL)).toEqual({
      id: 'a-slug',
      width: 200,
      height: 160,
      preview: 'https://static.klipy.com/a-sm.webp',
      url: 'https://static.klipy.com/a-md.webp',
      sentWidth: 480,
      sentHeight: 384,
    })
  })

  it('parses a page exactly as the layer does: order, duplicates, the next page', () => {
    const pages: unknown[] = [
      body([FULL, FULL, OFF_HOST, NO_WEBP, STRING_SIZES], 2, true),
      body([FULL], 1, false),
      body([], 3, true),
      body('not an array'),
      { result: false, data: { data: [] } },
      null,
      42,
      { result: true, data: null },
    ]
    for (const raw of pages) {
      expect(shared.toPage(raw)).toEqual(layer.toPage(raw))
    }
    // OFF_HOST parses too: its sm rendition is off the host, its md one is not.
    expect(shared.toPage(pages[0])).toEqual({
      items: [layer.toGif(FULL), layer.toGif(OFF_HOST), layer.toGif(STRING_SIZES)],
      next: 3,
    })
    expect(defined(shared.toPage(pages[1])).next).toBeNull()
  })

  it('carries no client half: no createKlipy, no key-in-path helper, no customer id, no share ping', () => {
    for (const name of ['createKlipy', 'klipyUrl', 'klipyShareUrl', 'customerIdFor', 'latestRequest', 'KLIPY_BASE'] as const) {
      expect(name in shared, `${name} must not be copied to the server side`).toBe(false)
    }
  })
})
