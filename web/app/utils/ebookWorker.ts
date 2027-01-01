import { opfsFiles, type Ingested } from '../data/ebooks/files'
import type { EpubMetadata } from '../data/ebooks/epub'

type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: { name: string; message: string; code?: string } }

/** What the ebook worker answers: taking a file in, and reading only its metadata for a preview. */
export type EbookWorker = {
  ingest: (file: Blob) => Promise<Ingested>
  preview: (file: Blob) => Promise<EpubMetadata>
}

/**
 * The ingest for one member's folder (`data/ebooks/ebooks.ts`, `Ingest`), run in a worker
 * (`data/ebooks/worker.ts`): reading a 20 MB EPUB and copying it never holds up a frame, and the
 * share confirmation's match preview reads metadata the same way, without writing a copy. Started
 * on the first file. Where a module worker cannot start, the same code runs here on the main thread.
 */
export function ebookWorker(dir: string): EbookWorker {
  let worker: Worker | null | undefined
  let next = 0
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }>()

  function start(): Worker | null {
    if (worker !== undefined) return worker
    try {
      worker = new Worker(new URL('../data/ebooks/worker.ts', import.meta.url), { type: 'module', name: 'libellus-ebooks' })
      worker.onmessage = (event: MessageEvent<Reply>) => {
        const reply = event.data
        const call = waiting.get(reply.id)
        if (!call) return
        waiting.delete(reply.id)
        if (reply.ok) call.resolve(reply.result)
        else call.reject(Object.assign(new Error(reply.error.message), { name: reply.error.name, code: reply.error.code }))
      }
      worker.onerror = (event) => {
        // The worker could not load (a missing chunk): everything waiting fails, the next file runs here.
        event.preventDefault()
        for (const call of waiting.values()) call.reject(new Error('worker'))
        waiting.clear()
        worker?.terminate()
        worker = null
      }
    } catch {
      worker = null
    }
    return worker
  }

  function call<T>(file: Blob, preview: boolean): Promise<T> {
    const running = start()
    // fflate stays out of the app's entry either way: here it comes in its own chunk.
    if (!running) {
      const result = preview
        ? import('../data/ebooks/ingest').then(({ readEbookMetadata }) => readEbookMetadata(file))
        : import('../data/ebooks/ingest').then(({ ingestEbook }) => ingestEbook(file, { dir, files: opfsFiles() }))
      return result as Promise<T>
    }
    const id = ++next
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve: resolve as (value: unknown) => void, reject })
      running.postMessage({ id, file, dir, preview })
    })
  }

  return {
    ingest: (file) => call<Ingested>(file, false),
    preview: (file) => call<EpubMetadata>(file, true),
  }
}
