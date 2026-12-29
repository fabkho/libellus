/**
 * The manual-book sheet's hand-off after an add (components/book/ManualSheet.vue):
 * the store consumes the form and closes Search first, then the created Book opens
 * through the shell controller when there is one (legacy router push outside the
 * shell). A failed/refused add opens nothing. Pure so tests drive the event order.
 */
export async function openManualBook<TEntry extends { book: { id: string } }>(
  submit: () => Promise<TEntry | null>,
  openers: {
    open?: (to: string) => Promise<unknown> | unknown
    navigate: (to: string) => Promise<unknown> | unknown
  },
): Promise<unknown> {
  const entry = await submit()
  if (!entry) return null
  const to = `/book/${entry.book.id}`
  return openers.open ? openers.open(to) : openers.navigate(to)
}
