import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const web = fileURLToPath(new URL('..', import.meta.url))
const app = join(web, 'app')
const read = (path: string) => readFileSync(join(app, path), 'utf8')

function vueFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.vue'))
    .map((entry) => join(entry.parentPath, entry.name))
}

describe('tall covers use the shared ratio-aware frame', () => {
  it('keeps the reserved slot size and fits tall artwork inside it without stretching', () => {
    const cover = read('components/ui/BookCover.vue')
    expect(cover).toContain("useCoverFit(source, frameEl, '--book-cover-ratio')")
    expect(cover).toContain('calc(var(${sizeVar.value}) * 1.5)')
    expect(cover).toContain('height: var(--book-cover-h);')
    expect(cover).toContain('width: min(100%, calc(var(--book-cover-h) * var(--book-cover-ratio, 0.6666667)));')
    expect(cover).toContain('aspect-ratio: auto;')
    expect(cover).toContain('transform: translateX(-50%);')
    expect(cover).toContain(':whole="whole"')
    expect(cover).toContain('const fallback = ref(false)')
    expect(cover).toContain('!fallback.value && props.src')
    expect(cover).toContain('@fallback="onFallback"')
    expect(cover).toContain('fallback.value = value')
  })

  it('routes every app cover through the shared frame except the Book sheet hero and its peeks', () => {
    const direct: string[] = []
    for (const file of vueFiles(app)) {
      if (/<UiCover\b/.test(readFileSync(file, 'utf8'))) direct.push(file.slice(app.length + 1))
    }
    expect(direct.sort()).toEqual([
      'components/book/DetailBody.vue',
      'components/book/SheetPeek.vue',
      'components/ui/BookCover.vue',
    ])
    expect(read('components/book/DetailBody.vue')).toContain('useSheetCoverFit(')
    expect(read('components/book/SheetPeek.vue')).toContain('useSheetCoverFit(')
    expect(read('components/ui/BookCover.vue')).toContain('<UiCover')
  })
})
