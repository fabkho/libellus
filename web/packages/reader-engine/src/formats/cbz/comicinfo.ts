/**
 * Bounded ComicInfo.xml reader.
 *
 * A small hand-written XML scanner (no DOMParser, HTML parser, markup renderer or network) extracts a
 * bounded metadata/hint subset. DTD/ENTITY declarations and unknown entities make the optional file
 * be ignored; malformed or oversized ComicInfo never fails the archive. Bibliographic fields are
 * plain text, truncated to C1 metadata caps. Page references are zero-based ordinals; invalid,
 * out-of-range, duplicate or inconsistent references are ignored rather than guessed.
 */
import type { ComicMetadata, ReadingDirection } from '../../types'
import type { ZipResource } from '../zip/resource'
import { isReaderError, raceWithSignal, readerError } from './errors'

export type ComicInfoHintsResult = {
  readonly direction?: ReadingDirection
  readonly coverPage?: number
  readonly widePages?: readonly number[]
}

export type ComicInfoResult = {
  readonly metadata: ComicMetadata
  readonly hints: ComicInfoHintsResult
}

export type ComicInfoOptions = {
  readonly pageCount: number
  readonly maxStringLength: number
  readonly maxArrayLength: number
  readonly maxComicInfoBytes: number
}

const MAX_XML_DEPTH = 12
const MAX_ATTRS = 64
const MAX_ATTR_VALUE = 1024

function localName(name: string): string {
  const colon = name.indexOf(':')
  return (colon === -1 ? name : name.slice(colon + 1)).toLowerCase()
}

function decodeEntity(entity: string): string | null {
  switch (entity) {
    case 'amp':
      return '&'
    case 'lt':
      return '<'
    case 'gt':
      return '>'
    case 'quot':
      return '"'
    case 'apos':
      return "'"
    default:
      break
  }
  if (entity.startsWith('#')) {
    const hex = entity[1] === 'x' || entity[1] === 'X'
    const digits = entity.slice(hex ? 2 : 1)
    if (digits.length === 0 || digits.length > 8) return null
    const code = Number.parseInt(digits, hex ? 16 : 10)
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null
    try {
      return String.fromCodePoint(code)
    } catch {
      return null
    }
  }
  return null
}

function decodeXmlText(input: string): string | null {
  if (!input.includes('&')) return input
  let result = ''
  let position = 0
  while (position < input.length) {
    const amp = input.indexOf('&', position)
    if (amp === -1) {
      result += input.slice(position)
      break
    }
    result += input.slice(position, amp)
    const semi = input.indexOf(';', amp + 1)
    if (semi === -1 || semi - amp > 16) return null
    const decoded = decodeEntity(input.slice(amp + 1, semi))
    if (decoded === null) return null
    result += decoded
    position = semi + 1
  }
  return result
}

type ParsedTag = {
  readonly closing: boolean
  readonly selfClosing: boolean
  readonly name: string
  readonly attrs: Record<string, string>
}

function parseTag(raw: string): ParsedTag | null {
  let position = 0
  const len = raw.length
  const isSpace = (ch: string) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
  while (position < len && isSpace(raw.charAt(position))) position += 1
  let closing = false
  if (raw[position] === '/') {
    closing = true
    position += 1
  }
  const nameStart = position
  while (position < len && !isSpace(raw.charAt(position)) && raw[position] !== '/' && raw[position] !== '=') position += 1
  const rawName = raw.slice(nameStart, position)
  if (!rawName || !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(rawName)) return null
  const name = localName(rawName)
  const attrs: Record<string, string> = {}
  let selfClosing = false
  let attrCount = 0
  while (position < len) {
    while (position < len && isSpace(raw.charAt(position))) position += 1
    if (position >= len) break
    const ch = raw.charAt(position)
    if (ch === '/') {
      if (position !== len - 1) return null
      selfClosing = true
      break
    }
    if (closing) return null
    const attrStart = position
    while (position < len && !isSpace(raw.charAt(position)) && raw[position] !== '=' && raw[position] !== '/' && raw[position] !== '>') {
      position += 1
    }
    const rawAttr = raw.slice(attrStart, position)
    if (!rawAttr || !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(rawAttr)) return null
    while (position < len && isSpace(raw.charAt(position))) position += 1
    if (raw[position] !== '=') return null
    position += 1
    while (position < len && isSpace(raw.charAt(position))) position += 1
    const quote = raw[position]
    if (quote !== '"' && quote !== "'") return null
    position += 1
    const valueStart = position
    const valueEnd = raw.indexOf(quote, position)
    if (valueEnd === -1) return null
    position = valueEnd + 1
    const rawValue = raw.slice(valueStart, valueEnd)
    if (rawValue.length > MAX_ATTR_VALUE) return null
    const value = decodeXmlText(rawValue)
    if (value === null) return null
    attrCount += 1
    if (attrCount > MAX_ATTRS) return null
    attrs[localName(rawAttr)] = value
  }
  return { closing, selfClosing, name, attrs }
}

function clampText(input: string, maxLength: number): string {
  let replaced = ''
  for (const ch of input) {
    const code = ch.charCodeAt(0)
    replaced += code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127 ? ' ' : ch
  }
  const cleaned = replaced.trim()
  if (maxLength <= 0) return ''
  if (cleaned.length <= maxLength) return cleaned
  let out = ''
  let count = 0
  for (const ch of cleaned) {
    if (count >= maxLength) break
    out += ch
    count += 1
  }
  return out
}

function parseNonNegativeInt(value: string | undefined): number | null {
  if (value === undefined) return null
  const trimmed = value.trim()
  if (!/^\d{1,9}$/.test(trimmed)) return null
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function parsePositiveInt(value: string | undefined): number | null {
  const parsed = parseNonNegativeInt(value)
  return parsed !== null && parsed > 0 ? parsed : null
}

function parseBoolean(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false
  return undefined
}

type RawPage = {
  readonly index: number | null
  readonly doublePage: boolean | undefined
  readonly width: number | undefined
  readonly height: number | undefined
  readonly cover: boolean
}

function parseRawPage(attrs: Record<string, string>): RawPage {
  const index = parseNonNegativeInt(attrs['image'])
  const doublePage = parseBoolean(attrs['doublepage'])
  const widthRaw = attrs['width'] ?? attrs['imagewidth']
  const heightRaw = attrs['height'] ?? attrs['imageheight']
  let width: number | undefined
  let height: number | undefined
  if (widthRaw !== undefined || heightRaw !== undefined) {
    const parsedWidth = parsePositiveInt(widthRaw)
    const parsedHeight = parsePositiveInt(heightRaw)
    if (parsedWidth !== null && parsedHeight !== null) {
      width = parsedWidth
      height = parsedHeight
    }
  }
  const type = attrs['type']
  let cover = false
  if (type !== undefined) {
    const normalized = type.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')
    cover = normalized === 'frontcover' || normalized === 'cover'
  }
  return { index, doublePage, width, height, cover }
}

function normalizeDirectionValue(raw: string): ReadingDirection | 'unknown' | null {
  const value = raw.trim().toLowerCase().replace(/[\s_-]+/g, '')
  if (value === 'yesandrighttoleft' || value === 'righttoleft' || value === 'rtl' || value === 'yes') return 'rtl'
  if (value === 'lefttoright' || value === 'ltr' || value === 'no') return 'ltr'
  if (value === 'unknown' || value === '') return 'unknown'
  return null
}

function emptyResult(): ComicInfoResult {
  return { metadata: {}, hints: {} }
}

/** Parser core (exported for focused tests with in-memory XML only). */
export function parseComicInfoText(text: string, options: ComicInfoOptions): ComicInfoResult | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > options.maxComicInfoBytes) return null
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  // Never trust or parse DTD/internal/external entity declarations.
  if (/<!\s*(DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)/i.test(source)) return null

  const maxElementText = Math.min(
    options.maxComicInfoBytes,
    (Math.max(1, options.maxStringLength) + 16) * (Math.max(1, options.maxArrayLength) + 4),
  )
  const maxNodes = Math.min(8192, options.pageCount * 2 + 256)
  const fields = new Map<string, string>()
  const directionRaw: string[] = []
  let declaredPageCount: number | undefined
  const rawPages: RawPage[] = []
  const stack: { name: string; text: string }[] = []
  let rootSeen = false
  let rootClosed = false
  let nodeCount = 0
  let malformed = false

  const appendText = (raw: string): void => {
    if (raw.length === 0) return
    if (stack.length === 0) {
      if (raw.trim().length > 0) malformed = true
      return
    }
    const top = stack.at(-1)
    if (!top) return
    if (top.text.length < maxElementText) {
      const remaining = maxElementText - top.text.length
      top.text += raw.length > remaining ? raw.slice(0, remaining) : raw
    }
  }

  const captureField = (name: string, rawText: string): void => {
    const decoded = decodeXmlText(rawText)
    if (decoded === null) {
      malformed = true
      return
    }
    if (name === 'manga' || name === 'readingdirection') {
      directionRaw.push(decoded)
      return
    }
    if (name === 'pagecount') {
      if (declaredPageCount === undefined) {
        const parsed = parsePositiveInt(decoded)
        if (parsed !== null) declaredPageCount = parsed
      }
      return
    }
    if (name === 'page') return
    if (
      name === 'title' ||
      name === 'series' ||
      name === 'number' ||
      name === 'writers' ||
      name === 'publisher'
    ) {
      if (!fields.has(name)) fields.set(name, decoded)
    }
  }

  const finishOpenElement = (name: string, rawText: string): void => {
    if (stack.length === 1) {
      captureField(name, rawText)
    } else if (stack.length === 0) {
      if (name !== 'comicinfo') malformed = true
      rootClosed = true
    }
  }

  let i = 0
  while (i < source.length) {
    if (malformed) return null
    const lt = source.indexOf('<', i)
    if (lt === -1) {
      appendText(source.slice(i))
      break
    }
    if (lt > i) appendText(source.slice(i, lt))
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4)
      if (end === -1) return null
      i = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9)
      if (end === -1) return null
      appendText(source.slice(lt + 9, end))
      i = end + 3
      continue
    }
    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2)
      if (end === -1) return null
      i = end + 2
      continue
    }
    if (source.startsWith('<!', lt)) return null

    let j = lt + 1
    let quote: string | null = null
    while (j < source.length) {
      const ch = source.charAt(j)
      if (quote !== null) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      j += 1
    }
    if (j >= source.length) return null
    const parsed = parseTag(source.slice(lt + 1, j))
    if (!parsed) return null
    i = j + 1

    if (parsed.closing) {
      if (stack.length === 0) return null
      const open = stack.pop()
      if (!open) return null
      if (open.name !== parsed.name) return null
      finishOpenElement(open.name, open.text)
      continue
    }

    if (stack.length === 0) {
      if (rootSeen || rootClosed || parsed.name !== 'comicinfo') return null
      rootSeen = true
    } else {
      if (!rootSeen || rootClosed) return null
      if (stack.length >= MAX_XML_DEPTH) return null
    }
    nodeCount += 1
    if (nodeCount > maxNodes) return null

    if (parsed.name === 'page') {
      const parent = stack[stack.length - 1]?.name
      if (parent === 'pages') rawPages.push(parseRawPage(parsed.attrs))
    }
    stack.push({ name: parsed.name, text: '' })
    if (parsed.selfClosing) {
      const open = stack.pop()
      if (!open) return null
      finishOpenElement(open.name, open.text)
    }
  }

  if (malformed || !rootSeen || !rootClosed || stack.length !== 0) return null

  const maxString = Math.max(1, options.maxStringLength)
  const maxArray = Math.max(1, options.maxArrayLength)
  const clamped = (name: string): string => {
    const value = fields.get(name)
    return value === undefined ? '' : clampText(value, maxString)
  }
  const metadata: ComicMetadata = {}
  const title = clamped('title')
  if (title.length > 0) (metadata as { title?: string }).title = title
  const series = clamped('series')
  if (series.length > 0) (metadata as { series?: string }).series = series
  const number = clamped('number')
  if (number.length > 0) (metadata as { number?: string }).number = number
  const publisher = clamped('publisher')
  if (publisher.length > 0) (metadata as { publisher?: string }).publisher = publisher
  const rawWriters = fields.get('writers')
  if (rawWriters !== undefined) {
    const writers: string[] = []
    for (const part of rawWriters.split(/[,\n]/)) {
      const name = clampText(part, maxString)
      if (name.length > 0) writers.push(name)
      if (writers.length >= maxArray) break
    }
    if (writers.length > 0) (metadata as { writers?: readonly string[] }).writers = writers
  }

  let direction: ReadingDirection | undefined
  const directions = new Set<ReadingDirection>()
  for (const raw of directionRaw) {
    const normalized = normalizeDirectionValue(raw)
    if (normalized === 'ltr' || normalized === 'rtl') directions.add(normalized)
  }
  if (directions.size === 1) direction = [...directions][0]
  // Conflicting authored directions are ignored (undefined); never guessed.

  const pageRefsTrustworthy = declaredPageCount === undefined || declaredPageCount === options.pageCount
  let coverPage: number | undefined
  let widePages: number[] | undefined
  if (pageRefsTrustworthy) {
    const byIndex = new Map<number, RawPage>()
    const duplicated = new Set<number>()
    for (const raw of rawPages) {
      if (raw.index === null) continue
      if (raw.index < 0 || raw.index >= options.pageCount) continue
      if (byIndex.has(raw.index)) {
        duplicated.add(raw.index)
        continue
      }
      byIndex.set(raw.index, raw)
    }
    const coverIndices = new Set<number>()
    const wide: number[] = []
    for (const [index, raw] of byIndex) {
      if (duplicated.has(index)) continue
      if (raw.cover) coverIndices.add(index)
      const doublePage = raw.doublePage === true
      const landscape =
        raw.width !== undefined && raw.height !== undefined && raw.width > 0 && raw.height > 0 && raw.width > raw.height
      if (doublePage || landscape) wide.push(index)
    }
    if (coverIndices.size === 1) coverPage = [...coverIndices][0]
    if (wide.length > 0) widePages = wide.sort((a, b) => a - b)
  }

  const hints: ComicInfoHintsResult = {
    ...(direction !== undefined ? { direction } : {}),
    ...(coverPage !== undefined ? { coverPage } : {}),
    ...(widePages !== undefined ? { widePages } : {}),
  }
  return { metadata, hints }
}

export async function readComicInfo(
  resource: ZipResource,
  comicInfoPaths: readonly string[],
  options: ComicInfoOptions,
  signal?: AbortSignal,
): Promise<ComicInfoResult | null> {
  // Absent metadata is normal; multiple candidates are ambiguous and ignored safely.
  if (comicInfoPaths.length !== 1) return null
  const [path] = comicInfoPaths
  if (!path) return null
  const entry = resource.entry(path)
  if (!entry || entry.directory) return null
  if (entry.uncompressedSize <= 0 || entry.uncompressedSize > options.maxComicInfoBytes) return null
  let bytes: Uint8Array | null
  try {
    bytes = await raceWithSignal(
      resource.readBytes(path, { signal, maxBytes: options.maxComicInfoBytes }),
      signal,
    )
  } catch (error) {
    if (signal?.aborted) throw readerError('canceled', 'aborted')
    if (isReaderError(error) && error.code === 'canceled') throw error
    // Malformed/oversized/unsupported optional metadata never fails the archive.
    return null
  }
  if (!bytes || bytes.length === 0 || bytes.length > options.maxComicInfoBytes) return null
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
  return parseComicInfoText(text, options)
}

export { emptyResult as emptyComicInfoResult }
