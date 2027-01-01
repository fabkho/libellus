import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

/**
 * The Book sheet Collections row is one whole-row picker button (icon, title, summary,
 * chevron), with no nested collection links; the standalone Book page keeps its chips.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const row = read('components/collections/BookRow.vue')
const body = read('components/book/DetailBody.vue')
const sheet = read('components/book/DetailSheet.vue')

const template = row.slice(row.indexOf('<template>'), row.indexOf('<style scoped>'))
const sheetStart = template.indexOf("frame === 'sheet'")
const sheetBranch = template.slice(template.lastIndexOf('<button', sheetStart), template.indexOf('<template v-else>'))
const pageBranch = template.slice(template.indexOf('<template v-else>'))

describe('Book sheet Collections row', () => {
  it('passes the frame from the body and renders one real button for the whole row', () => {
    expect(squash(body)).toContain(squash(`
      <CollectionsBookRow
        v-if="book"
        :book="book"
        :entry="entry"
        :book-key="key"
        :frame="frame"
      />
    `))
    expect(row).toContain("frame?: 'page' | 'sheet'")
    expect(squash(sheetBranch)).toContain(squash('<button v-if="frame === \'sheet\'" type="button"'))
    expect(sheetBranch.match(/<button\b/g)).toHaveLength(1)
    expect(sheetBranch).not.toContain('<a ')
    expect(sheetBranch).not.toContain('NuxtLink')
    expect(sheetBranch).toContain('class="collections-row')
    expect(sheetBranch).toContain('min-h-(--size-touch)')
    expect(sheetBranch).toContain('focus-visible:outline-2')
    expect(sheetBranch).toContain('focus-visible:-outline-offset-2')
    expect(sheetBranch).toContain('focus-visible:outline-accent')
    expect(sheetBranch).toContain('aria-haspopup="dialog"')
    expect(sheetBranch).toContain('data-testid="book.addToCollection"')
    expect(sheetBranch).toContain('@click="collections.openPicker(book, entry, bookKey)"')
    for (const part of ['collections-icon', 'collections-title', 'collections-summary', 'add-chevron']) expect(sheetBranch, part).toContain(part)
    expect(sheetBranch).not.toContain('data-testid="book.collection"')
    expect(sheetBranch).not.toContain('collections-chips')
    // The picker is a sibling after the button, never inside it.
    expect(sheetBranch.indexOf('</button>')).toBeGreaterThan(-1)
    expect(template.indexOf('<CollectionsPickerSheet')).toBeGreaterThan(template.lastIndexOf('</button>'))
  })

  it('keeps the offline disabled rule and the picker owner unchanged', () => {
    expect(row).toContain('const pickOffline = computed(() => !online.value && !props.entry)')
    expect(sheetBranch).toContain(':disabled="pickOffline"')
    expect(row).toContain("const addLabel = computed(() => (pickOffline.value ? t('common.offline') : t('collections.addTo')))")
    expect(row).toContain("chips.value.map((collection) => collection.name).join(t('notes.section.dot'))")
    expect(row).toContain("import { useCollectionsStore } from '~/stores/collections'")
    expect(row).toContain('void collections.loadMemberships(entryId)')
    expect(row).toContain('void collections.loadList()')
  })

  it('removes the sheet chips row and its extra grid row/styles', () => {
    const style = row.slice(row.indexOf('<style scoped>'))
    expect(style).toContain('.book-sheet-surface .collections-card .collections-row')
    expect(style).not.toContain('.book-sheet-surface .collections-card .collections-chips')
    expect(style).not.toContain('.book-sheet-surface .collections-card .collections-add')
    expect(style).not.toContain('grid-row: 2')
    expect(sheet).not.toContain("book.collections'] .collections-add")
  })

  it('keeps the standalone page chips and add trigger', () => {
    expect(pageBranch).toContain('NuxtLink')
    expect(pageBranch).toContain('data-testid="book.collection"')
    expect(pageBranch).toContain('collections-chips')
    expect(pageBranch).toContain('data-testid="book.addToCollection"')
    expect(pageBranch).toContain('@click="collections.openPicker(book, entry, bookKey)"')
    expect(pageBranch).toContain(':disabled="pickOffline"')
    expect(pageBranch).toContain(':aria-label="addLabel"')
    expect(pageBranch).toContain("t('collections.addTo')")
    expect(pageBranch).toContain("t('common.offline')")
  })
})
