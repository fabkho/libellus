import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * What's new is manual only (docs/parity.md, "What's new"): nothing checks by
 * itself or remembers a device marker; Settings' "Version · What's new" calls
 * `show` and opens the one sheet any time.
 */

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useWhatsNew', () => {
  it('is manual only: show opens it, no check or device marker exists', async () => {
    vi.stubGlobal('useAppConfig', () => ({ release: { version: '1.9.0', date: '2026-11-02', sections: [] } }))
    vi.stubGlobal('useState', (_key: string, init: () => boolean) => ref(init()))
    const { useWhatsNew } = await import('@/composables/useWhatsNew')
    const whatsNew = useWhatsNew()

    expect(whatsNew.minor).toBe('1.9')
    expect(whatsNew.open.value).toBe(false)
    expect('check' in whatsNew).toBe(false)
    whatsNew.show()
    expect(whatsNew.open.value).toBe(true)
  })
})
