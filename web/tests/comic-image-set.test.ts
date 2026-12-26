// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { createApp, nextTick } from 'vue'
import { stripTypeScriptTypes } from 'node:module'
import { compileScript, parse } from 'vue/compiler-sfc'
import * as orderHelpers from '@/components/comics/imageSetOrder'
import {
  DEFAULT_IMAGE_SET_ORDER_WORDS,
  IMAGE_SET_ERROR_NOTICE_KEYS,
  IMAGE_SET_ORDER_MESSAGE_KEYS,
  formatImageSetOrderWords,
  handleImageSetOrderKey,
  isImageSetOrderEditableTarget,
  moveImageSetOrderItem,
  moveImageSetOrderItemTo,
  naturalImageSetOrder,
  normalizeImageSetOrder,
  resolveImageSetOrderNotice,
  resolveImageSetOrderWords,
  reverseImageSetOrder,
  toImageSetOrderModel,
  validateImageSetOrderItems,
  type ImageSetOrderItem,
} from '@/components/comics/imageSetOrder'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const COMPONENT_PATH = path.resolve(HERE, '../app/components/comics/ImageSetOrder.vue')
const HELPER_PATH = path.resolve(HERE, '../app/components/comics/imageSetOrder.ts')

function items(): ImageSetOrderItem[] {
  return [
    { handle: 'h-10', name: 'page10.png', width: 3, height: 2 },
    { handle: 'h-2', name: 'page2.png', width: 800, height: 1200, thumbnailUrl: 'blob:local-thumb' },
    { handle: 'h-02', name: 'page02.png' },
    { handle: 'h-unicode', name: '章/ページ1.png' },
  ]
}

function toCommonJs(code: string): string {
  let output = code.replace(
    /import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]/g,
    (_match, specifiers: string, moduleId: string) => {
      const bindings = specifiers
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !part.startsWith('type '))
        .map((part) => part.replace(/\s+as\s+/, ': '))
        .join(', ')
      return `const { ${bindings} } = __require(${JSON.stringify(moduleId)})`
    },
  )
  output = output.replace(/export\s+default\s+/, 'module.exports.default = ')
  return output
}

function mountComponent(props: Record<string, unknown>) {
  const source = fs.readFileSync(COMPONENT_PATH, 'utf8')
  const { descriptor, errors } = parse(source, { filename: COMPONENT_PATH })
  expect(errors).toEqual([])
  const compiled = compileScript(descriptor, { id: 'image-set-order-test', inlineTemplate: true })
  const js = toCommonJs(stripTypeScriptTypes(compiled.content, { mode: 'transform' }))
  const module = { exports: {} as { default?: unknown } }
  const localRequire = (id: string) => {
    if (id === 'vue') return Vue
    if (id === './imageSetOrder' || id === './imageSetOrder.ts') return orderHelpers
    throw new Error(`unexpected component import: ${id}`)
  }
  new Function('__require', 'module', 'exports', js)(localRequire, module, module.exports)
  const component = module.exports.default as Record<string, unknown>
  expect(component).toBeTruthy()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(component, props)
  app.mount(host)
  return { app, host }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('image-set order component (jsdom)', () => {
  it('renders the natural preview order, thumbnails, accessible names and announces count', async () => {
    const mounted = mountComponent({ modelValue: items() })
    await nextTick()
    const rows = Array.from(mounted.host.querySelectorAll<HTMLElement>('li[data-handle]'))
    expect(rows.map((row) => row.dataset.handle)).toEqual(
      naturalImageSetOrder(items()).map((item) => item.handle),
    )
    const section = mounted.host.querySelector('[data-testid="image-set-order"]')!
    expect(section.getAttribute('role')).toBe('region')
    expect(section.getAttribute('aria-label')).toBe(DEFAULT_IMAGE_SET_ORDER_WORDS.label)
    expect(mounted.host.querySelector('[data-testid="order-count"]')?.textContent).toContain('4 pages')
    const thumb = mounted.host.querySelector<HTMLImageElement>('img.image-set-order__image')
    expect(thumb?.getAttribute('src')).toBe('blob:local-thumb')
    expect(thumb?.getAttribute('alt')).toBe('page2.png')
    expect(mounted.host.querySelector('[role="alert"]')).toBeNull()
    expect(mounted.host.querySelector('[role="status"]')?.getAttribute('aria-live')).toBe('polite')
    const buttons = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('button'))
    expect(buttons.length).toBeGreaterThan(0)
    for (const button of buttons) {
      expect(button.type).toBe('button')
      expect((button.getAttribute('aria-label') ?? button.textContent ?? '').trim().length).toBeGreaterThan(0)
    }
    mounted.app.unmount()
  })

  it('reverses and restores natural order, emits ordered model, and never mutates the input array', async () => {
    const initial = items()
    const snapshot = initial.map((item) => ({ ...item }))
    const updates: string[][] = []
    const orderedModels: orderHelpers.ImageSetOrderModel[] = []
    const mounted = mountComponent({
      modelValue: initial,
      'onUpdate:modelValue': (next: ImageSetOrderItem[]) => {
        updates.push(next.map((item) => item.handle))
      },
      onOrdered: (model: orderHelpers.ImageSetOrderModel) => {
        orderedModels.push(model)
      },
    })
    await nextTick()
    const naturalHandles = naturalImageSetOrder(initial).map((item) => item.handle)
    const reverse = mounted.host.querySelector<HTMLButtonElement>('button[data-action="reverse"]')!
    reverse.click()
    await nextTick()
    const reversedHandles = reverseImageSetOrder(naturalImageSetOrder(initial)).map((item) => item.handle)
    expect(updates.at(-1)).toEqual(reversedHandles)
    expect(orderedModels.at(-1)).toEqual(toImageSetOrderModel(reverseImageSetOrder(naturalImageSetOrder(initial))))
    expect(
      Array.from(mounted.host.querySelectorAll<HTMLElement>('li[data-handle]')).map((row) => row.dataset.handle),
    ).toEqual(reversedHandles)

    const natural = mounted.host.querySelector<HTMLButtonElement>('button[data-action="natural"]')!
    natural.click()
    await nextTick()
    expect(updates.at(-1)).toEqual(naturalHandles)
    expect(
      Array.from(mounted.host.querySelectorAll<HTMLElement>('li[data-handle]')).map((row) => row.dataset.handle),
    ).toEqual(naturalHandles)
    expect(initial).toEqual(snapshot)
    mounted.app.unmount()
  })

  it('moves a page with the 44px move controls, keeps focus on the same handle and disables boundary buttons', async () => {
    const updates: string[][] = []
    const mounted = mountComponent({
      modelValue: items(),
      'onUpdate:modelValue': (next: ImageSetOrderItem[]) => updates.push(next.map((item) => item.handle)),
    })
    await nextTick()
    const initialOrder = naturalImageSetOrder(items()).map((item) => item.handle)
    const secondHandle = initialOrder[1]!
    const secondRow = mounted.host.querySelector<HTMLElement>(`li[data-handle="${secondHandle}"]`)!
    const down = secondRow.querySelector<HTMLButtonElement>('button[data-move="down"]')!
    expect(down.getAttribute('aria-label')).toBe('Move page 2 down')
    expect(down.disabled).toBe(false)
    down.focus()
    expect(document.activeElement).toBe(down)
    down.click()
    await nextTick()
    await nextTick()
    expect(updates.at(-1)).toEqual([initialOrder[0], initialOrder[2], secondHandle, initialOrder[3]])
    // Focus stays on the moved page's control after reordering.
    const active = document.activeElement as HTMLButtonElement
    expect(active.dataset.imageSetHandle).toBe(secondHandle)
    expect(active.dataset.move).toBe('down')
    // First row up is disabled; last row down is disabled.
    const firstRow = mounted.host.querySelector<HTMLElement>('li[data-handle]:first-child')!
    expect(firstRow.querySelector<HTMLButtonElement>('button[data-move="up"]')!.disabled).toBe(true)
    const lastRow = mounted.host.querySelector<HTMLElement>('li[data-handle]:last-child')!
    expect(lastRow.querySelector<HTMLButtonElement>('button[data-move="down"]')!.disabled).toBe(true)
    // Moving the last row down is a no-op (no emit, focus stays usable).
    const lastDown = lastRow.querySelector<HTMLButtonElement>('button[data-move="down"]')!
    expect(lastDown.disabled).toBe(true)
    mounted.app.unmount()
  })

  it('supports Alt+Arrow keyboard reordering and leaves editable targets/browser shortcuts alone', async () => {
    const updates: string[][] = []
    const mounted = mountComponent({
      modelValue: items(),
      'onUpdate:modelValue': (next: ImageSetOrderItem[]) => updates.push(next.map((item) => item.handle)),
    })
    await nextTick()
    const initialOrder = naturalImageSetOrder(items()).map((item) => item.handle)
    const secondHandle = initialOrder[1]!
    const secondRow = mounted.host.querySelector<HTMLElement>(`li[data-handle="${secondHandle}"]`)!
    const up = secondRow.querySelector<HTMLButtonElement>('button[data-move="up"]')!
    up.focus()
    up.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }))
    await nextTick()
    await nextTick()
    expect(updates.at(-1)).toEqual([secondHandle, initialOrder[0], initialOrder[2], initialOrder[3]])
    expect((document.activeElement as HTMLButtonElement).dataset.imageSetHandle).toBe(secondHandle)
    // Alt+End moves the focused page to the end.
    const status = mounted.host.querySelector('[data-testid="order-status"]')!
    const active = document.activeElement as HTMLButtonElement
    active.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', altKey: true, bubbles: true, cancelable: true }))
    await nextTick()
    await nextTick()
    expect(updates.at(-1)!.at(-1)).toBe(secondHandle)
    expect(status.textContent).toContain('of 4')
    // No modifier or Ctrl+Alt is not handled; inputs are ignored.
    const plain = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
    active.dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(false)
    expect(isImageSetOrderEditableTarget({ tagName: 'INPUT' })).toBe(true)
    expect(
      handleImageSetOrderKey(
        { key: 'ArrowUp', altKey: true, target: { tagName: 'INPUT' } },
        items(),
        initialOrder[1]!,
      ),
    ).toBeNull()
    mounted.app.unmount()
  })

  it('shows error and vertical-strip limit notices through keys/words without locale coupling', async () => {
    const limitKey = IMAGE_SET_ORDER_MESSAGE_KEYS.errorStripTooLarge
    const mounted = mountComponent({
      modelValue: items(),
      notice: { key: limitKey, tone: 'limit' },
    })
    await nextTick()
    const alert = mounted.host.querySelector('[data-testid="order-notice"]')!
    expect(alert.getAttribute('role')).toBe('alert')
    expect(alert.getAttribute('data-tone')).toBe('limit')
    expect(alert.textContent).toContain('Split it into shorter images locally')
    mounted.app.unmount()

    const localized = mountComponent({
      modelValue: items(),
      notice: { key: limitKey, text: 'Einzelner Streifen zu groß. Bitte lokal teilen.' },
      words: { label: 'Bildreihenfolge', reverse: 'Umkehren', errors: { [limitKey]: 'lokal teilen' } },
    })
    await nextTick()
    expect(localized.host.querySelector('[data-testid="order-notice"]')?.textContent).toContain('lokal teilen')
    expect(localized.host.querySelector('button[data-action="reverse"]')?.textContent).toContain('Umkehren')
    localized.app.unmount()

    // Unknown notice without text renders nothing rather than a raw key.
    const silent = mountComponent({ modelValue: items(), notice: { key: 'comics.imageSet.error.unknown' } })
    await nextTick()
    expect(silent.host.querySelector('[data-testid="order-notice"]')).toBeNull()
    silent.app.unmount()
  })

  it('handles empty/duplicate input safely and disables controls when disabled', async () => {
    const empty = mountComponent({ modelValue: [] })
    await nextTick()
    expect(empty.host.querySelector('[data-testid="order-empty"]')?.textContent).toContain('No images selected')
    expect(empty.host.querySelector<HTMLButtonElement>('button[data-action="reverse"]')!.disabled).toBe(true)
    expect(validateImageSetOrderItems([]).ok).toBe(false)
    empty.app.unmount()

    const duplicates = validateImageSetOrderItems([
      { handle: 'a', name: 'same.png' },
      { handle: 'a', name: 'other.png' },
    ])
    expect(duplicates).toEqual({
      ok: false,
      notice: { key: IMAGE_SET_ORDER_MESSAGE_KEYS.errorDuplicate, tone: 'error' },
    })

    const disabled = mountComponent({ modelValue: items(), disabled: true })
    await nextTick()
    const section = disabled.host.querySelector('[data-testid="image-set-order"]')!
    expect(section.getAttribute('aria-busy')).toBe('true')
    for (const button of Array.from(disabled.host.querySelectorAll<HTMLButtonElement>('button'))) {
      expect(button.disabled).toBe(true)
    }
    disabled.app.unmount()
  })

  it('keeps pure ordering/keyboard helpers deterministic and locale-independent', () => {
    const list = items()
    const natural = naturalImageSetOrder(list).map((item) => item.handle)
    expect(naturalImageSetOrder(list).map((item) => item.handle)).toEqual(natural)
    // Original array order untouched.
    expect(list.map((item) => item.handle)).toEqual(['h-10', 'h-2', 'h-02', 'h-unicode'])
    expect(normalizeImageSetOrder(list, 'incoming').map((item) => item.handle)).toEqual([
      'h-10',
      'h-2',
      'h-02',
      'h-unicode',
    ])
    expect(moveImageSetOrderItem(list, 'missing', 1)).toBe(list)
    expect(moveImageSetOrderItem(list, 'h-2', 0)).toBe(list)
    expect(moveImageSetOrderItemTo(list, 'h-2', 99).at(-1)?.handle).toBe('h-2')
    expect(reverseImageSetOrder(reverseImageSetOrder(list)).map((item) => item.handle)).toEqual(
      list.map((item) => item.handle),
    )
    expect(formatImageSetOrderWords('Page {page} of {count}', { page: 2, count: 5 })).toBe('Page 2 of 5')
    expect(formatImageSetOrderWords('Page {page} of {missing}')).toBe('Page {page} of {missing}')
    expect(resolveImageSetOrderWords({ label: 'Eigene' })).toMatchObject({
      label: 'Eigene',
      reverse: DEFAULT_IMAGE_SET_ORDER_WORDS.reverse,
    })
    expect(resolveImageSetOrderNotice({ key: IMAGE_SET_ORDER_MESSAGE_KEYS.errorTooLarge }, DEFAULT_IMAGE_SET_ORDER_WORDS)).toContain(
      'size limit',
    )
    expect(IMAGE_SET_ERROR_NOTICE_KEYS.too_large).toBe(IMAGE_SET_ORDER_MESSAGE_KEYS.errorTooLarge)
    // Every declared message key is stable and namespaced (for I2 locale declaration).
    const keys = Object.values(IMAGE_SET_ORDER_MESSAGE_KEYS)
    expect(new Set(keys).size).toBe(keys.length)
    for (const key of keys) expect(key.startsWith('comics.imageSet.')).toBe(true)
  })
})

describe('image-set order component boundary and accessibility checks', () => {
  const source = fs.readFileSync(COMPONENT_PATH, 'utf8')
  const helper = fs.readFileSync(HELPER_PATH, 'utf8')

  it('compiles as an isolated SFC with no store, Book, router, locale, network or file-write coupling', () => {
    const { descriptor, errors } = parse(source, { filename: COMPONENT_PATH })
    expect(errors).toEqual([])
    const compiled = compileScript(descriptor, { id: 'image-set-order-check', inlineTemplate: true })
    expect(compiled.content).toBeTruthy()
    for (const forbidden of [
      /useI18n/,
      /\$t\(/,
      /from ['"]~\/stores/,
      /from ['"]@\/stores/,
      /useRoute|useRouter|navigateTo/,
      /fetch\(|XMLHttpRequest|WebSocket/,
      /localStorage|sessionStorage|indexedDB/,
      /writeFile|createWritable|showSaveFilePicker/,
      /\/data\/ebooks|\/pages\/book|\/api\//,
    ]) {
      expect(helper).not.toMatch(forbidden)
      expect(source).not.toMatch(forbidden)
    }
    // The helper may import only the pure engine order comparator.
    const imports = [...helper.matchAll(/from ['"]([^'"]+)['"]/g)].map((match) => match[1])
    expect(imports).toEqual(['@libellus/reader-engine/raster'])
    // No raw HTML rendering in the template.
    expect(source).not.toMatch(/v-html/)
  })

  it('declares 44px touch targets, visible focus, reduced motion, live regions and responsive layout', () => {
    expect(source).toMatch(/min-height:\s*44px/)
    expect(source).toMatch(/min-width:\s*44px/)
    expect(source).toMatch(/:focus-visible/)
    expect(source).toMatch(/outline:\s*2px/)
    expect(source).toMatch(/prefers-reduced-motion:\s*reduce/)
    expect(source).toMatch(/role="status"/)
    expect(source).toMatch(/aria-live="polite"/)
    expect(source).toMatch(/role="alert"/)
    expect(source).toMatch(/@media\s*\(max-width:\s*560px\)/)
    expect(source).toMatch(/filter:\s*none/)
    expect(source).not.toMatch(/invert\(/)
    expect(source).not.toMatch(/autoplay/)
    expect(source).not.toMatch(/objectURL|createObjectURL|revokeObjectURL/)
  })
})
