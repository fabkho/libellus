/**
 * The ordered list a Book link was tapped in (docs/MOTION.md, Book sheet pager):
 * a list surface provides its current ordered Book keys; Link captures a
 * snapshot on the tap (`utils/bookSheetTrigger.ts`) and the open Book sheet can
 * also read the live source by id to append keys the list loaded since.
 */
import { inject, onScopeDispose, provide, type InjectionKey } from 'vue'
import { sanitizePagerKeys } from '~/utils/bookSheetPager'

export type BookPagerSource = {
  id: string
  /** The list's ordered keys now, or null when it has nothing listable. */
  keys: () => string[]
}

const BOOK_PAGER_SOURCE: InjectionKey<BookPagerSource> = Symbol('book-pager-source')
const sources = new Map<string, () => unknown[] | null | undefined>()
let sequence = 0

/** Keys of a still-mounted source (appended pages become visible to an open sheet). */
export function liveBookPagerKeys(listId: string | null | undefined): string[] {
  if (!listId) return []
  const read = sources.get(listId)
  if (!read) return []
  try {
    return sanitizePagerKeys(read())
  } catch {
    return []
  }
}

/** Creates a registered source; the calling component/layer provides it to its Book links. */
export function createBookPagerSource(getKeys: () => readonly unknown[] | null | undefined): BookPagerSource {
  const id = `pager-${++sequence}`
  const read = () => getKeys()
  sources.set(id, read)
  let released = false
  const release = () => {
    if (released) return
    released = true
    sources.delete(id)
  }
  onScopeDispose(release)
  return {
    id,
    keys: () => sanitizePagerKeys(read()),
  }
}

/** Provide an ordered list's Book keys to every Book link under it. */
export function provideBookPagerSource(getKeys: () => readonly unknown[] | null | undefined): BookPagerSource {
  const source = createBookPagerSource(getKeys)
  provide(BOOK_PAGER_SOURCE, source)
  return source
}

/** The nearest list surface's pager source, or null (a single Book, card or direct link). */
export function injectBookPagerSource(): BookPagerSource | null {
  return inject(BOOK_PAGER_SOURCE, null)
}
