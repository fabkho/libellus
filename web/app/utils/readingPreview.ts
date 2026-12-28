import { PAGE_CEILING, type ProgressValue } from '../data/progress'

export const PREVIEW_STATES = ['start', 'reading', 'updated', 'end'] as const
export type PreviewState = (typeof PREVIEW_STATES)[number]
export type PreviewAction = 'update' | 'undo' | 'finish' | 'menu'

export interface ReadingPreview {
  progress: ProgressValue
  action: Exclude<PreviewAction, 'menu'>
  gain?: { amount: number; unit: 'page' | 'percent' }
}

/** A sample, never a Library entry or a pending save. Only Last page offers Finish,
 * even if the sample gain reaches the last page or the open read is already there. */
export function readingPreview(
  actual: ProgressValue | null,
  total: number | null,
  state: PreviewState,
  from: 'start' | 'reading',
): ReadingPreview {
  const pages = actual ? 'page' in actual : !!total
  const start: ProgressValue = pages ? { page: 0 } : { percent: 0 }
  if (state === 'end') return { progress: pages && total ? { page: total } : { percent: 100 }, action: 'finish' }
  const base = (state === 'updated' ? from : state) === 'start' ? start : actual ?? start
  if (state !== 'updated') return { progress: base, action: 'update' }

  // Keep the unit the reader uses. For a percentage there is no reliable page to advance from.
  if ('page' in base) {
    const page = Math.min(base.page + 24, total ?? PAGE_CEILING)
    return { progress: { page }, action: 'undo', gain: { amount: page - base.page, unit: 'page' } }
  }
  const percent = Math.min(base.percent + 10, 100)
  return { progress: { percent }, action: 'undo', gain: { amount: percent - base.percent, unit: 'percent' } }
}
