import { describe, expect, it } from 'vitest'
import { createCollections, mapCollectionError, type Collection, type CollectionSummary } from '@/data/collections'
import { readCollections, saveCollections } from '@/data/deviceLibrary'
import type { DeviceStorage } from '@/data/localData'
import { createOutbox, createSender, memoryOutboxStorage, type OutboxItem, type SendOutcome } from '@/data/outbox'
import type { QueuedAction, QueuedWrite, WriteQueue } from '@/data/queuedWrites'

/**
 * Collections Undo offline: the repository queues restore_collection_entry after
 * remove_from_collection with its exact position, the outbox sends it in order (straight to the
 * idempotent RPC), maps its refusals, drops it after a refused remove, and the device copy keeps
 * positions and the summary.
 */

const SHELF = '00000000-0000-4000-8000-000000000001'
const ENTRY = '00000000-0000-4000-8000-000000000002'

const summary = (overrides: Partial<CollectionSummary> = {}): CollectionSummary => ({
  id: SHELF,
  name: 'Shelf',
  position: 1,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-20T08:00:00Z',
  count: 2,
  covers: [],
  ...overrides,
})

const write = (action: QueuedAction, args: Record<string, unknown>, about = 'Shelf'): QueuedWrite => ({
  action,
  args,
  about,
  queuedAt: new Date(0).toISOString(),
  entryId: ENTRY,
})

const item = (overrides: Partial<OutboxItem> = {}): OutboxItem => ({
  id: '00000000-0000-4000-8000-000000000003',
  memberId: 'm',
  action: 'restore_collection_entry',
  args: { p_collection: SHELF, p_entry: ENTRY, p_position: 3 },
  about: 'Shelf',
  queuedAt: new Date(0).toISOString(),
  attempts: 0,
  retryAt: 0,
  ...overrides,
})

function memoryDevice(): DeviceStorage & { keys: () => string[] } {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    keys: () => [...items.keys()].sort(),
  }
}

describe('Collections restore errors and offline queue', () => {
  it('maps the restore refusals from their database messages', () => {
    expect(mapCollectionError({ message: 'entry_missing', code: 'P0002' })).toBe('entry_missing')
    expect(mapCollectionError({ message: 'position_invalid', code: '22023' })).toBe('position_invalid')
    expect(mapCollectionError({ message: 'position_taken', code: '23505' })).toBe('position_taken')
    expect(mapCollectionError({ message: 'collection_missing', code: 'P0002' })).toBe('collection_missing')
    expect(mapCollectionError({ message: 'not_signed_in', code: '42501' })).toBe('not_signed_in')
  })

  it('queues restore after remove with the exact position, and refuses an unknown Collection offline', async () => {
    const added: QueuedWrite[] = []
    const queue: WriteQueue = {
      open: () => true,
      holds: () => true,
      entry: () => null,
      entryForBook: () => null,
      collection: (id) => (id === SHELF ? summary() : null),
      add: async (value) => {
        added.push(value)
        return value
      },
    }
    const collections = createCollections({} as never, { online: () => false, queue })

    expect((await collections.removeEntry(SHELF, ENTRY)).error).toBeNull()
    expect(await collections.restoreEntry(SHELF, ENTRY, 3)).toEqual({ data: { position: 3 }, error: null })
    expect(added.map((value) => value.action)).toEqual(['remove_from_collection', 'restore_collection_entry'])
    expect(added[1]).toMatchObject({
      entryId: ENTRY,
      args: { p_collection: SHELF, p_entry: ENTRY, p_position: 3 },
    })
    expect((await collections.restoreEntry('00000000-0000-4000-8000-000000000099', ENTRY, 3)).error).toBe('offline')
    expect(added).toHaveLength(2)
  })

  it('sends a queued restore straight to restore_collection_entry and maps its refusal', async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = []
    let reply: { data: unknown; error: { message: string; code?: string } | null; status: number } = {
      data: { position: 3 },
      error: null,
      status: 200,
    }
    const send = createSender({
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args })
        return reply
      },
    } as never)

    expect(await send(item())).toEqual({ kind: 'taken', result: { position: 3 } })
    expect(calls).toEqual([{ fn: 'restore_collection_entry', args: { p_collection: SHELF, p_entry: ENTRY, p_position: 3 } }])

    reply = { data: null, error: { message: 'position_taken', code: '23505' }, status: 400 }
    expect(await send(item())).toEqual({ kind: 'refused', code: 'position_taken' })
  })
})

describe('the outbox restore line', () => {
  function line(remove: SendOutcome, restore: SendOutcome) {
    const sent: QueuedAction[] = []
    const outbox = createOutbox({
      memberId: 'm',
      storage: memoryOutboxStorage(),
      send: async (queued) => {
        sent.push(queued.action)
        return queued.action === 'remove_from_collection' ? remove : restore
      },
    })
    return { outbox, sent }
  }

  it('sends remove then restore in order and reports a restore refusal as a collections failure', async () => {
    const taken: SendOutcome = { kind: 'taken', result: {} }
    const { outbox, sent } = line(taken, { kind: 'refused', code: 'position_taken' })
    await outbox.add(write('remove_from_collection', { p_collection: SHELF, p_entry: ENTRY }))
    await outbox.add(write('restore_collection_entry', { p_collection: SHELF, p_entry: ENTRY, p_position: 3 }))

    const report = await outbox.flush()
    expect(sent).toEqual(['remove_from_collection', 'restore_collection_entry'])
    expect(report.refused).toEqual([
      expect.objectContaining({ action: 'restore_collection_entry', code: 'position_taken', domain: 'collections', about: 'Shelf' }),
    ])
    expect(report.waiting).toBe(0)
    expect(outbox.failures()).toHaveLength(1)
    expect(outbox.items()).toEqual([])
  })

  it('drops a restore waiting behind a remove that was refused, so no phantom row is put back', async () => {
    const { outbox, sent } = line({ kind: 'refused', code: 'not_in_collection' }, { kind: 'taken', result: {} })
    await outbox.add(write('remove_from_collection', { p_collection: SHELF, p_entry: ENTRY }))
    await outbox.add(write('restore_collection_entry', { p_collection: SHELF, p_entry: ENTRY, p_position: 3 }))

    const report = await outbox.flush()
    expect(sent).toEqual(['remove_from_collection'])
    expect(report.refused).toEqual([expect.objectContaining({ action: 'remove_from_collection', code: 'not_in_collection' })])
    expect(report.waiting).toBe(0)
    expect(outbox.items()).toEqual([])
  })

  it('keeps a later restore after its own remove', async () => {
    const outcomes: SendOutcome[] = [
      { kind: 'refused', code: 'not_in_collection' },
      { kind: 'taken', result: {} },
      { kind: 'taken', result: {} },
    ]
    const sent: QueuedAction[] = []
    const outbox = createOutbox({
      memberId: 'm',
      storage: memoryOutboxStorage(),
      send: async (queued) => {
        sent.push(queued.action)
        return outcomes.shift() ?? { kind: 'taken', result: {} }
      },
    })
    for (const action of ['remove_from_collection', 'restore_collection_entry', 'remove_from_collection', 'restore_collection_entry'] as const) {
      await outbox.add(write(action, { p_collection: SHELF, p_entry: ENTRY, p_position: 3 }))
    }
    await outbox.flush()
    expect(sent).toEqual(['remove_from_collection', 'remove_from_collection', 'restore_collection_entry'])
  })
})

describe("the device's Collections copy", () => {
  it('keeps positions, the cached summary and memberships through save and read', () => {
    const storage = memoryDevice()
    const list = [summary({ count: 2 }), summary({ id: 'other', name: 'Other', updatedAt: '2026-10-01T00:00:00Z', count: 0 })]
    const collection: Collection = {
      id: SHELF,
      name: 'Shelf',
      position: 1,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-20T08:00:00Z',
      entries: [],
      addedAt: { [ENTRY]: '2026-10-01T00:00:00Z' },
      positions: { [ENTRY]: 3, other: 4 },
    }
    expect(saveCollections(storage, { memberId: 'm', list, collections: [collection], memberships: { [ENTRY]: [SHELF] } })).toBe(true)
    const read = readCollections(storage, 'm')
    expect(read?.list).toEqual(list)
    expect(read?.collections[0]?.positions).toEqual({ [ENTRY]: 3, other: 4 })
    expect(read?.collections[0]?.addedAt).toEqual({ [ENTRY]: '2026-10-01T00:00:00Z' })
    expect(read?.memberships).toEqual({ [ENTRY]: [SHELF] })
    expect(read?.list[0]).toMatchObject({ count: 2, updatedAt: '2026-10-20T08:00:00Z' })
  })
})
