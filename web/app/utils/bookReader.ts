/**
 * The Book reader host's narrow contract (components/book/DetailReader.vue):
 * the state `useBookDetailContent` owns for the prose reader and the comic
 * surface, and the approximate-resume offer. Kept in one shared type file so
 * the host, the content composable and the integration wiring agree without
 * importing the whole Book content into the reader host.
 */
import type { ComicRecord } from '~/data/ebooks/comic'
import type { ComicPlaceLayout } from '~/data/reader/comicPlace'
import type { PageDocument } from '@libellus/reader-engine/types'

export interface ReaderOpenComic {
  record: ComicRecord
  document: PageDocument
  initialPage: number
  initialOffsetFraction: number
  layout?: ComicPlaceLayout
}

export interface ReaderApproximateOffer {
  readonly page: number
  readonly count: number
}

export type ComicCloseMode = 'close' | 'release'
