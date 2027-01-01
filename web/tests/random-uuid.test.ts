import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { uuid } from '@/data/queuedWrites'
import { installRandomUuidFallback, randomUuid, uuidFromBytes, type RandomSource } from '~/utils/randomUuid'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const EXPECTED = '00010203-0405-4607-8809-0a0b0c0d0e0f'
const sixteen = () => Uint8Array.from({ length: 16 }, (_, i) => i)
const fill = (bytes: Uint8Array) => {
  bytes.set(sixteen().subarray(0, bytes.length))
  return bytes
}

describe('randomUuid', () => {
  it('formats bytes as a v4 UUID and sets the version and variant bits', () => {
    expect(uuidFromBytes(sixteen())).toBe(EXPECTED)
    expect(uuidFromBytes(sixteen())).toMatch(UUID_V4)
  })

  it('uses native crypto.randomUUID when it is a function, without touching getRandomValues', () => {
    const native = vi.fn(() => 'native-id')
    const getRandomValues = vi.fn(fill)
    expect(randomUuid({ randomUUID: native, getRandomValues })).toBe('native-id')
    expect(native).toHaveBeenCalledTimes(1)
    expect(getRandomValues).not.toHaveBeenCalled()
  })

  it('falls back to crypto.getRandomValues when randomUUID is missing (insecure context)', () => {
    const getRandomValues = vi.fn(fill)
    const source: RandomSource = { getRandomValues }
    expect(randomUuid(source)).toBe(EXPECTED)
    expect(randomUuid(source)).toMatch(UUID_V4)
    expect(getRandomValues).toHaveBeenCalledTimes(2)
    expect(getRandomValues.mock.calls[0]?.[0]).toHaveLength(16)
  })

  it('falls back when randomUUID is present but not a function', () => {
    const source = { randomUUID: 'not a function' as unknown as () => string, getRandomValues: fill }
    expect(randomUuid(source)).toBe(EXPECTED)
    expect(randomUuid(source)).toMatch(UUID_V4)
  })

  it('throws when no secure random source exists', () => {
    expect(() => randomUuid({})).toThrow('crypto.randomUUID and crypto.getRandomValues are unavailable')
  })

  it('queuedWrites.uuid shares the same v4 formatting', () => {
    expect(uuid(fill)).toBe(EXPECTED)
  })
})

describe('installRandomUuidFallback', () => {
  it('installs a v4 randomUUID from getRandomValues when the context has none', () => {
    const source: RandomSource = { getRandomValues: fill }
    expect(installRandomUuidFallback(source)).toBe(true)
    expect(typeof source.randomUUID).toBe('function')
    expect(source.randomUUID?.()).toBe(EXPECTED)
    expect(randomUuid(source)).toMatch(UUID_V4)
    // A second call leaves the installed function in place.
    expect(installRandomUuidFallback(source)).toBe(false)
  })

  it('replaces a non-function randomUUID and leaves a native function untouched', () => {
    const broken: RandomSource = { randomUUID: 'nope' as unknown as () => string, getRandomValues: fill }
    expect(installRandomUuidFallback(broken)).toBe(true)
    expect(broken.randomUUID?.()).toBe(EXPECTED)

    const native = vi.fn(() => 'native-id')
    const working: RandomSource = { randomUUID: native, getRandomValues: fill }
    expect(installRandomUuidFallback(working)).toBe(false)
    expect(randomUuid(working)).toBe('native-id')
  })

  it('leaves a source without getRandomValues alone', () => {
    const source: RandomSource = {}
    expect(installRandomUuidFallback(source)).toBe(false)
    expect(source.randomUUID).toBeUndefined()
  })
})

describe('app client call sites use the shared helper', () => {
  it('does not call crypto.randomUUID directly in the migrated screens, stores and import job', () => {
    const files = [
      'components/together/SetupSheet.vue',
      'stores/buddyRead.ts',
      'stores/notes.ts',
      'data/import/startJob.ts',
    ]
    for (const file of files) {
      const source = readFileSync(new URL(`../app/${file}`, import.meta.url), 'utf8')
      expect(source, file).not.toContain('crypto.randomUUID')
      expect(source, file).toMatch(/from '.*\/randomUuid'/)
      expect(source, file).toMatch(/randomUuid\(\)|randomUuid[,)]/)
    }
  })
})
