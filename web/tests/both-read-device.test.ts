import { describe, expect, it } from 'vitest'
import {
  BOTH_READ_BOOKS,
  BOTH_READ_FRIENDS,
  BOTH_READ_KEEP_DAYS,
  DEVICE_BOTH_READ_KEY,
  DEVICE_BOTH_READ_VERSION,
  bothReadOf,
  forgetBothRead,
  readBothRead,
  sameBothRead,
  saveBothRead,
} from '../app/data/bothReadDevice'
import type { DeviceStorage } from '../app/data/localData'
import type { BothRead } from '../app/data/socialShapes'

/** The device's copy of "You both read": a whitelist, one member's, bounded, never stale, never foreign. */

function memory(): DeviceStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    get length() {
      return data.size
    },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  }
}

const KEY = 'c0ffeec0ffeec0ffeec0ffeec0ffeec0'

const read = (n: number, extra: Record<string, unknown> = {}): BothRead =>
  ({
    book: { id: `b${n}`, title: `T${n}`, authors: ['A'], year: 2020, coverUrl: `https://is1-ssl.mzstatic.com/${n}.jpg`, coverThumbhash: 'th', coverColors: { dominant: '#aaaaaa', secondary: '#bbbbbb' }, coverKey: KEY, coverWidths: [120, 240, 360, 600], manual: false, unverified: false, ...extra },
    mine: { rating: 16, endedOn: '2025-01-02' },
    hers: { rating: null, endedOn: '2025-01-01' },
    ...extra,
  }) as BothRead

const NOW = new Date('2026-10-20T10:00:00Z')

describe('the device copy of You both read', () => {
  it('keeps an answer for the member who saved it and gives it back equal', () => {
    const storage = memory()
    const items = [read(1), read(2)]
    expect(saveBothRead(storage, 'ada', 'ida', items, NOW)).toBe(true)
    expect(readBothRead(storage, 'ada', 'ida', NOW)).toEqual(items)
    expect(readBothRead(storage, 'ada', 'someone-else', NOW)).toBeNull()
  })

  it('is never another member\'s (signing in as someone else reads none, and her save replaces the old)', () => {
    const storage = memory()
    saveBothRead(storage, 'ada', 'ida', [read(1)], NOW)
    expect(readBothRead(storage, 'bea', 'ida', NOW)).toBeNull()
    saveBothRead(storage, 'bea', 'ida', [read(2)], NOW)
    expect(readBothRead(storage, 'ada', 'ida', NOW)).toBeNull()
    expect(readBothRead(storage, 'bea', 'ida', NOW)?.[0]?.book.id).toBe('b2')
  })

  it('writes the whitelisted keys only: nothing else of an answer reaches the device', () => {
    const storage = memory()
    saveBothRead(storage, 'ada', 'ida', [read(1, { review: 'a secret review', email: 'ida@example.com', pages: 300 })], NOW)
    const raw = storage.getItem(DEVICE_BOTH_READ_KEY)
    if (!raw) throw new Error('nothing saved')
    expect(raw).not.toMatch(/secret|example\.com|pages|review|email/)
    const stored = readBothRead(storage, 'ada', 'ida', NOW)
    const [item] = stored ?? []
    if (!item) throw new Error('Fixture failed: no stored item')
    expect(Object.keys(item).sort()).toEqual(['book', 'hers', 'mine'])
    expect(Object.keys(item.book).sort()).toEqual(['authors', 'coverColors', 'coverKey', 'coverThumbhash', 'coverUrl', 'coverWidths', 'id', 'manual', 'title', 'unverified', 'year'])
    expect(Object.keys(item.mine).sort()).toEqual(['endedOn', 'rating'])
  })

  it('keeps the key and widths of the stored copy, checked: junk is as good as none, and an older copy without them reads as none', () => {
    const storage = memory()
    saveBothRead(storage, 'ada', 'ida', [read(1), read(2, { coverKey: 'not-a-key' }), read(3, { coverWidths: ['wide', 5, 99999] }), read(4, { coverKey: null, coverWidths: null })], NOW)
    const items = readBothRead(storage, 'ada', 'ida', NOW)
    if (!items) throw new Error('Fixture failed: no saved books')
    expect(items[0]?.book).toMatchObject({ coverKey: KEY, coverWidths: [120, 240, 360, 600] })
    expect(items[1]?.book).toMatchObject({ coverKey: null, coverWidths: null })
    expect(items[2]?.book, 'a key with no usable width is no copy').toMatchObject({ coverKey: null, coverWidths: null })
    expect(items[3]?.book).toMatchObject({ coverKey: null, coverWidths: null })
    // A v1 copy written before the fields existed is still this shape: its Books read without a copy (the fallback chain).
    const old = read(5) as unknown as { book: Record<string, unknown> }
    delete old.book.coverKey
    delete old.book.coverWidths
    storage.setItem(DEVICE_BOTH_READ_KEY, JSON.stringify({ version: DEVICE_BOTH_READ_VERSION, data: { memberId: 'ada', friends: { ida: { savedAt: NOW.toISOString(), items: [old] } } } }))
    const restored = readBothRead(storage, 'ada', 'ida', NOW)?.[0]
    expect(restored?.book).toMatchObject({ id: 'b5', coverKey: null, coverWidths: null })
  })

  it('is ignored when old, of another version, torn or foreign', () => {
    const storage = memory()
    saveBothRead(storage, 'ada', 'ida', [read(1)], NOW)
    const later = new Date(NOW.getTime() + (BOTH_READ_KEEP_DAYS + 1) * 86_400_000)
    expect(readBothRead(storage, 'ada', 'ida', later)).toBeNull()
    storage.setItem(DEVICE_BOTH_READ_KEY, '{"version":0,"data":{}}')
    expect(readBothRead(storage, 'ada', 'ida', NOW)).toBeNull()
    storage.setItem(DEVICE_BOTH_READ_KEY, '{torn')
    expect(readBothRead(storage, 'ada', 'ida', NOW)).toBeNull()
    storage.setItem(DEVICE_BOTH_READ_KEY, JSON.stringify({ version: 1, data: { memberId: 'ada', friends: { ida: { savedAt: NOW.toISOString(), items: [{ nothing: true }] } } } }))
    expect(readBothRead(storage, 'ada', 'ida', NOW)).toBeNull()
  })

  it('is bounded: the least recently saved friends go, a longer answer keeps its newest Books', () => {
    const storage = memory()
    for (let i = 0; i < BOTH_READ_FRIENDS + 2; i++) saveBothRead(storage, 'ada', `f${i}`, [read(i)], new Date(NOW.getTime() + i * 1000))
    expect(readBothRead(storage, 'ada', 'f0', NOW)).toBeNull()
    expect(readBothRead(storage, 'ada', 'f1', NOW)).toBeNull()
    expect(readBothRead(storage, 'ada', `f${BOTH_READ_FRIENDS + 1}`, NOW)).not.toBeNull()
    saveBothRead(storage, 'ada', 'big', Array.from({ length: BOTH_READ_BOOKS + 50 }, (_, i) => read(i)), new Date(NOW.getTime() + 60_000))
    const big = readBothRead(storage, 'ada', 'big', NOW)
    expect(big).toHaveLength(BOTH_READ_BOOKS)
    expect(big?.[0]?.book.id).toBe('b0')
  })

  it('goes when asked (her section went off), and an empty answer keeps nothing', () => {
    const storage = memory()
    saveBothRead(storage, 'ada', 'ida', [read(1)], NOW)
    forgetBothRead(storage, 'ada', 'ida')
    expect(readBothRead(storage, 'ada', 'ida', NOW)).toBeNull()
    expect(storage.getItem(DEVICE_BOTH_READ_KEY)).toBeNull()
    saveBothRead(storage, 'ada', 'ida', [], NOW)
    expect(storage.getItem(DEVICE_BOTH_READ_KEY)).toBeNull()
  })

  it('removes the copy when the storage is full (an older one would be wrong) and survives a storage that throws', () => {
    const storage = memory()
    saveBothRead(storage, 'ada', 'ida', [read(1)], NOW)
    storage.setItem = () => {
      throw new Error('quota')
    }
    expect(saveBothRead(storage, 'ada', 'ida', [read(2)], NOW)).toBe(false)
    expect(readBothRead(storage, 'ada', 'ida', NOW)).toBeNull()
    expect(() => readBothRead({ ...storage, getItem: () => { throw new Error('off') } }, 'ada', 'ida', NOW)).not.toThrow()
  })

  it('writes nothing for an answer equal to the copy, renews its age after a day, and writes a change at once', () => {
    const storage = memory()
    let writes = 0
    const set = storage.setItem
    storage.setItem = (key, value) => {
      writes++
      set(key, value)
    }
    saveBothRead(storage, 'ada', 'ida', [read(1)], NOW)
    expect(writes).toBe(1)
    saveBothRead(storage, 'ada', 'ida', [read(1)], new Date(NOW.getTime() + 3_600_000))
    expect(writes, 'equal and fresh: untouched').toBe(1)
    saveBothRead(storage, 'ada', 'ida', [read(1)], new Date(NOW.getTime() + 25 * 3_600_000))
    expect(writes, 'equal, a day old: the age is renewed').toBe(2)
    saveBothRead(storage, 'ada', 'ida', [read(2)], new Date(NOW.getTime() + 25 * 3_600_000 + 1000))
    expect(writes, 'changed: written').toBe(3)
    expect(readBothRead(storage, 'ada', 'ida', NOW)?.[0]?.book.id).toBe('b2')
  })

  it('knows two answers are the same (a fresh answer equal to the copy changes nothing)', () => {
    expect(sameBothRead([read(1), read(2)], [read(1), read(2)])).toBe(true)
    expect(sameBothRead([read(1)], [read(2)])).toBe(false)
    expect(sameBothRead([read(1)], [{ ...read(1), mine: { rating: 12, endedOn: '2025-01-02' } }])).toBe(false)
    expect(bothReadOf({ book: { id: 1 } })).toBeNull()
  })
})
