import { expect, type Page } from '@playwright/test'
import { createCollections } from '../app/data/collections'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import type { TestMember } from '../tests/support/member'

export const must = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

export type SeededCollection = {
  collectionId: string
  titles: string[]
  cleanup: () => Promise<void>
}

/** A collection of run-tagged Books with varied title lengths; its cleanup removes only this fixture. */
export async function seedDragCollection(member: TestMember, titles: readonly string[]): Promise<SeededCollection> {
  const library = createLibrary(member.client)
  const collections = createCollections(member.client)
  const made = await collections.create('Drag order')
  if (made.error || !made.data) throw new Error(`Collection fixture failed: ${String(made.error)}`)
  const collectionId = made.data.id
  const entries = []
  const cleanup = async () => {
    await collections.delete(collectionId).catch(() => undefined)
    for (const entry of entries) await library.removeFromLibrary(entry.id).catch(() => undefined)
  }
  try {
    for (const title of titles) {
      const added = await library.addToLibrary(catalogueEdition(title))
      if (added.error || !added.data) throw new Error(`Book fixture failed: ${String(added.error)}`)
      entries.push(added.data)
      const put = await collections.addEntry(collectionId, added.data.book)
      if (put.error) throw new Error(`Collection entry fixture failed: ${String(put.error)}`)
    }
  } catch (error) {
    await cleanup()
    throw error
  }
  return { collectionId, titles: entries.map((entry) => entry.book.title), cleanup }
}

export const orderOf = (page: Page) => page.getByTestId('collection.entryTitle')

export async function expectOrder(page: Page, titles: readonly string[]) {
  await expect(orderOf(page)).toHaveText([...titles])
}

export async function rowEdgeY(page: Page, index: number, which: 'top' | 'bottom'): Promise<number> {
  const box = must(await page.getByTestId('collection.entry').nth(index).boundingBox())
  return which === 'top' ? box.y + 2 : box.y + box.height - 2
}
