/// <reference lib="webworker" />
import { classifyComicError, comicError } from './comic'
import { readComicLeaseCheck } from './comicDb'
import { createOpfsComicWriter } from './comicOpfs'
import { stageComicObject, type ComicWorkerReply, type ComicWorkerRequest } from './comicStage'
import { opfsFiles } from './files'

/**
 * Dedicated worker for comic copy staging (D1): owns the OPFS sync access
 * handle/stream writer and the per-chunk lease check. Started once by
 * `app/utils/comicIngestWorker.ts`; there is no main-thread fallback.
 */
const files = opfsFiles()
const openWriter = createOpfsComicWriter()
const active = new Map<number, AbortController>()

function reply(message: ComicWorkerReply) {
  self.postMessage(message)
}

self.onmessage = async (event: MessageEvent<ComicWorkerRequest>) => {
  const message = event.data
  if (!message || typeof message !== 'object') return
  if (message.type === 'cancel') {
    active.get(message.id)?.abort()
    return
  }
  if (message.type !== 'stage') return
  const { id, request } = message
  const controller = new AbortController()
  active.set(id, controller)
  try {
    const result = await stageComicObject({
      request,
      files,
      openWriter,
      signal: controller.signal,
      checkLease: async (lease) => {
        const stored = await readComicLeaseCheck(indexedDB, request.memberId)
        if (
          !stored ||
          stored.memberId !== request.memberId ||
          stored.ownerId !== lease.ownerId ||
          stored.epoch !== lease.epoch ||
          stored.jobId !== request.jobId
        ) {
          throw comicError('lease_lost')
        }
      },
    })
    reply({ id, ok: true, result })
  } catch (error) {
    reply({ id, ok: false, error: { code: classifyComicError(error).code } })
  } finally {
    active.delete(id)
  }
}
