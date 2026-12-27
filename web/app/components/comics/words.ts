/**
 * Copy for the comic reader surface. No i18n calls here: the component takes words by prop so the
 * shell stays portable and I1 can pass `t('comics.…')` values from the English/German locales.
 * Every key is listed in COMIC_MESSAGE_KEYS for I1's locale wiring.
 */
import type { ReaderErrorCode } from '@libellus/reader-engine/types'

export interface ComicReaderWords {
  readerLabel: string
  controls: string
  controlsButton: string
  close: string
  back: string
  previous: string
  next: string
  controlsShow: string
  controlsHide: string
  mode: string
  modePaged: string
  modeVertical: string
  direction: string
  directionLtr: string
  directionRtl: string
  keepAwake: string
  keepAwakeOn: string
  keepAwakeOff: string
  zoomLabel: string
  zoomIn: string
  zoomOut: string
  zoomReset: string
  zoomLevel: string
  rotate: string
  scrubDone: string
  pageRange: string
  pageSingle: string
  pageLabel: string
  pageSlider: string
  contents: string
  contentsNone: string
  contentsPage: string
  search: string
  searchPlaceholder: string
  searchClose: string
  searchClear: string
  searchCancel: string
  searchIdle: string
  searchNone: string
  searchNoneDetail: string
  searchFromStart: string
  searchCount: string
  searchNoText: string
  searchNoTextDetail: string
  room: string
  roomBlack: string
  roomSepia: string
  roomLight: string
  cover: string
  pairing: string
  pairingCover: string
  pairingOffset: string
  jump: string
  jumpLabel: string
  jumpPlaceholder: string
  jumpGo: string
  jumpInvalid: string
  retry: string
  preparing: string
  errorGeneric: string
  errorByCode: Partial<Record<ReaderErrorCode, string>>
  announceSingle: string
  announceRange: string
}

/** Message keys I1 adds to `i18n/locales/{en,de}.json`. Blanks in braces are named parameters. */
export const COMIC_MESSAGE_KEYS = {
  readerLabel: 'comics.reader.label',
  controls: 'comics.controls.label',
  controlsButton: 'comics.controls.button',
  close: 'comics.close',
  back: 'comics.back',
  previous: 'comics.previous',
  next: 'comics.next',
  controlsShow: 'comics.controls.show',
  controlsHide: 'comics.controls.hide',
  mode: 'comics.mode.label',
  modePaged: 'comics.mode.paged',
  modeVertical: 'comics.mode.vertical',
  direction: 'comics.direction.label',
  directionLtr: 'comics.direction.ltr',
  directionRtl: 'comics.direction.rtl',
  keepAwake: 'comics.awake',
  keepAwakeOn: 'comics.awakeOn',
  keepAwakeOff: 'comics.awakeOff',
  zoomLabel: 'comics.zoom.label',
  zoomIn: 'comics.zoom.in',
  zoomOut: 'comics.zoom.out',
  zoomReset: 'comics.zoom.reset',
  zoomLevel: 'comics.zoom.level',
  rotate: 'comics.rotate',
  scrubDone: 'comics.scrub.done',
  pageRange: 'comics.page.range',
  pageSingle: 'comics.page.single',
  pageLabel: 'comics.page.label',
  pageSlider: 'comics.page.slider',
  contents: 'comics.contents.label',
  contentsNone: 'comics.contents.none',
  contentsPage: 'comics.contents.page',
  search: 'comics.search.label',
  searchPlaceholder: 'comics.search.placeholder',
  searchClose: 'comics.search.close',
  searchClear: 'comics.search.clear',
  searchCancel: 'comics.search.cancel',
  searchIdle: 'comics.search.idle',
  searchNone: 'comics.search.none',
  searchNoneDetail: 'comics.search.noneDetail',
  searchFromStart: 'comics.search.fromStart',
  searchCount: 'comics.search.count',
  searchNoText: 'comics.search.noText',
  searchNoTextDetail: 'comics.search.noTextDetail',
  room: 'comics.room.label',
  roomBlack: 'comics.room.black',
  roomSepia: 'comics.room.sepia',
  roomLight: 'comics.room.light',
  cover: 'comics.cover',
  pairing: 'comics.pairing.label',
  pairingCover: 'comics.pairing.cover',
  pairingOffset: 'comics.pairing.offset',
  jump: 'comics.jump.title',
  jumpLabel: 'comics.jump.label',
  jumpPlaceholder: 'comics.jump.placeholder',
  jumpGo: 'comics.jump.go',
  jumpInvalid: 'comics.jump.invalid',
  retry: 'comics.retry',
  preparing: 'comics.preparing',
  errorGeneric: 'comics.error.generic',
  announceSingle: 'comics.announce.single',
  announceRange: 'comics.announce.range',
} as const

export const COMIC_ERROR_KEYS: readonly ReaderErrorCode[] = [
  'unsupported',
  'protected',
  'corrupt',
  'too_large',
  'no_storage',
  'canceled',
  'unavailable',
  'busy',
  'lease_lost',
  'incomplete_copy',
  'render_failed',
  'bad_range',
  'timed_out',
  'conflict',
]

export const DEFAULT_COMIC_WORDS: ComicReaderWords = {
  readerLabel: 'Comic reader',
  controls: 'Reader controls',
  controlsButton: 'Reader settings',
  close: 'Close',
  back: 'Back',
  previous: 'Previous',
  next: 'Next',
  controlsShow: 'Show controls',
  controlsHide: 'Hide controls',
  mode: 'Layout',
  modePaged: 'Paged',
  modeVertical: 'Vertical',
  direction: 'Direction',
  directionLtr: 'Left to right',
  directionRtl: 'Right to left',
  keepAwake: 'Keep the screen on',
  keepAwakeOn: 'While a PDF is open the screen stays on.',
  keepAwakeOff: 'The screen turns off as usual.',
  zoomLabel: 'Zoom',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomReset: 'Reset zoom',
  zoomLevel: 'Zoom {percent}%',
  rotate: 'Rotate',
  scrubDone: 'Done',
  pageRange: 'Pages {start}–{end} of {count}',
  pageSingle: 'Page {page} of {count}',
  pageLabel: 'Page {page}',
  pageSlider: 'Page slider',
  contents: 'Contents',
  contentsNone: 'This PDF has no contents.',
  contentsPage: 'p. {page}',
  search: 'Search',
  searchPlaceholder: 'Search in this PDF',
  searchClose: 'Close search',
  searchClear: 'Clear search',
  searchCancel: 'Cancel',
  searchIdle: 'Type at least two letters to search this PDF.',
  searchNone: 'No matches',
  searchNoneDetail: 'Nothing in this PDF matches “{query}”.',
  searchFromStart: 'From the beginning',
  searchCount: 'Matches: {count}',
  searchNoText: 'This PDF has no searchable text.',
  searchNoTextDetail: 'It looks like a scanned or image-only PDF, so there are no words to search.',
  room: 'Room',
  roomBlack: 'Black',
  roomSepia: 'Sepia',
  roomLight: 'Light',
  cover: 'Cover',
  pairing: 'Page pairing',
  pairingCover: 'Cover alone',
  pairingOffset: 'Pair from first page',
  jump: 'Jump to page',
  jumpLabel: 'Page number',
  jumpPlaceholder: 'Page',
  jumpGo: 'Go',
  jumpInvalid: 'Enter a page between 1 and {count}.',
  retry: 'Try again',
  preparing: 'Preparing PDF…',
  errorGeneric: 'This page could not be shown.',
  errorByCode: {
    unsupported: 'This format is not supported.',
    protected: 'This file is protected and cannot be opened.',
    corrupt: 'This file is damaged.',
    too_large: 'This file is too large to open here.',
    no_storage: 'There is not enough storage on this device.',
    canceled: 'The page load was cancelled.',
    unavailable: 'The file is not available on this device.',
    busy: 'The file is busy in another view.',
    lease_lost: 'The page was released and needs to be opened again.',
    incomplete_copy: 'The local copy is incomplete.',
    render_failed: 'This page could not be shown.',
    bad_range: 'The file could not be read.',
    timed_out: 'The page took too long to load.',
    conflict: 'This file changed while it was open.',
  },
  announceSingle: 'Page {page} of {count}',
  announceRange: 'Pages {start} to {end} of {count}',
}

export function resolveComicWords(partial?: Partial<ComicReaderWords>): ComicReaderWords {
  if (!partial) return DEFAULT_COMIC_WORDS
  return {
    ...DEFAULT_COMIC_WORDS,
    ...partial,
    errorByCode: { ...DEFAULT_COMIC_WORDS.errorByCode, ...(partial.errorByCode ?? {}) },
  }
}

export function formatComicWords(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

export function errorWords(words: ComicReaderWords, code: ReaderErrorCode): string {
  return words.errorByCode[code] ?? words.errorGeneric
}
