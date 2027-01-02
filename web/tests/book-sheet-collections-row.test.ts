import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

/**
 * The Book sheet Collections row is one whole-row picker button (icon, title, summary,
 * chevron), with no nested collection links and no old page chip variant.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const row = read('components/collections/BookRow.vue')
const body = read('components/book/DetailBody.vue')
const sheet = read('components/book/DetailSheet.vue')

const template = row.slice(row.indexOf('<template>'), row.indexOf('<style scoped>'))
const buttonStart = template.indexOf('<button')
const button = template.slice(buttonStart, template.indexOf('</button>', buttonStart))

describe('Book sheet Collections row', () => {
  it('renders one real button for the whole row and passes no old frame prop', () => {
    expect(squash(body)).toContain(squash(`
      <CollectionsBookRow
        v-if="book"
        :book="book"
        :entry="entry"
        :book-key="key"
      />
    `))
    expect(row).not.toContain("frame?: 'page' | 'sheet'")
    expect(row).not.toContain("frame === 'sheet'")
    expect(template.match(/<button\b/g)).toHaveLength(1)
    expect(template).not.toContain('<a ')
    expect(template).not.toContain('NuxtLink')
    expect(template).not.toContain('data-testid="book.collection"')
    expect(template).not.toContain('collections-chips')
    expect(button).toContain('class="collections-row')
    expect(button).toContain('min-h-(--size-touch)')
    expect(button).toContain('focus-visible:outline-2')
    expect(button).toContain('focus-visible:-outline-offset-2')
    expect(button).toContain('focus-visible:outline-accent')
    expect(button).toContain('aria-haspopup="dialog"')
    expect(button).toContain('data-testid="book.addToCollection"')
    expect(button).toContain('@click="collections.openPicker(book, entry, bookKey)"')
    for (const part of ['collections-icon', 'collections-title', 'collections-summary', 'add-chevron']) expect(button, part).toContain(part)
    // The picker is a sibling after the button, never inside it.
    expect(template.indexOf('<CollectionsPickerSheet')).toBeGreaterThan(template.indexOf('</button>'))
  })

  it('keeps the offline disabled rule and the picker owner unchanged', () => {
    expect(row).toContain('const pickOffline = computed(() => !online.value && !props.entry)')
    expect(button).toContain(':disabled="pickOffline"')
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
})
