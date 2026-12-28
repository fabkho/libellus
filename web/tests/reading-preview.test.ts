import { describe, expect, it } from 'vitest'
import { readingPreview } from '@/utils/readingPreview'

describe('Currently reading preview', () => {
  it('updates from the chosen state without changing the open read', () => {
    const actual = Object.freeze({ page: 52 })
    expect(readingPreview(actual, 288, 'start', 'reading').progress).toEqual({ page: 0 })
    expect(readingPreview(actual, 288, 'updated', 'start').progress).toEqual({ page: 24 })
    expect(readingPreview(actual, 288, 'updated', 'reading')).toEqual({
      progress: { page: 76 }, action: 'undo', gain: { amount: 24, unit: 'page' },
    })
    expect(readingPreview(actual, 288, 'reading', 'start')).toEqual({ progress: { page: 52 }, action: 'update' })
    expect(readingPreview(actual, 288, 'end', 'start')).toEqual({ progress: { page: 288 }, action: 'finish' })
  })

  it('keeps Undo available for a sample that reaches the end and shows only the actual gain', () => {
    expect(readingPreview({ page: 280 }, 288, 'updated', 'reading')).toEqual({
      progress: { page: 288 }, action: 'undo', gain: { amount: 8, unit: 'page' },
    })
    expect(readingPreview({ percent: 99 }, 288, 'updated', 'reading')).toEqual({
      progress: { percent: 100 }, action: 'undo', gain: { amount: 1, unit: 'percent' },
    })
  })

  it('keeps a recorded unit and never invents page counts', () => {
    expect(readingPreview(null, 288, 'reading', 'reading').progress).toEqual({ page: 0 })
    expect(readingPreview(null, null, 'reading', 'reading').progress).toEqual({ percent: 0 })
    expect(readingPreview({ page: 30 }, null, 'updated', 'reading').progress).toEqual({ page: 54 })
    expect(readingPreview({ page: 30 }, null, 'end', 'reading').progress).toEqual({ percent: 100 })
    expect(readingPreview({ percent: 30 }, null, 'updated', 'reading').progress).toEqual({ percent: 40 })
    expect(readingPreview({ percent: 30 }, 288, 'start', 'reading').progress).toEqual({ percent: 0 })
  })
})
