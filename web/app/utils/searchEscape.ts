/**
 * Top-layer ownership for Search's Escape listener (N2 core): Search closes on
 * Escape only when it is the top owner. An open barcode scanner (over Search)
 * or any modal layer opened above Search (the Book sheet, a child sheet, a
 * reader, Add/Manual) owns Escape and must never close Search underneath.
 * Pure so tests/book-sheet-core.test.ts drives the rule directly.
 */
export function searchOwnsEscape(
  event: { key: string },
  state: { scannerOpen: boolean; modalDepth: number },
): boolean {
  return event.key === 'Escape' && !state.scannerOpen && state.modalDepth === 0
}
