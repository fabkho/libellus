import { inject, provide, type InjectionKey } from 'vue'

// A swipe can reverse at any time. The inert card may read the same caches as
// the live Book, but must not start another set of lookups or host child sheets.
const peek: InjectionKey<boolean> = Symbol('book-peek')

export function provideBookPeek() {
  provide(peek, true)
}

export function useBookPeek() {
  return inject(peek, false)
}
