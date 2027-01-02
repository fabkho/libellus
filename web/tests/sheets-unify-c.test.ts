import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const MIGRATED = [
  'components/reader/ContentsSheet.vue',
  'components/reader/DefineSheet.vue',
  'components/reader/TranslateSheet.vue',
  'components/reader/TypeSheet.vue',
  'components/comics/ComicContents.vue',
  'components/comics/ComicReader.vue',
  'components/book/DetailReader.vue',
  'components/ebooks/CandidateSheet.vue',
  'components/ebooks/CopySheet.vue',
  'components/ebooks/EditionChoiceSheet.vue',
  'components/errors/DetailSheet.vue',
  'components/home/NextMenu.vue',
  'components/home/NextSheet.vue',
  'components/home/TogetherMenu.vue',
  'components/room/ReportSheet.vue',
  'components/series/EditSheet.vue',
  'components/series/Sheet.vue',
  'components/sharing/BookSheet.vue',
  'components/sharing/Sheet.vue',
  'components/shell/NameSheet.vue',
  'components/shell/SyncSheet.vue',
  'components/shell/WhatsNewSheet.vue',
  'pages/notes/[book]/index.vue',
] as const

describe('bottom-sheet unification batch C', () => {
  it('opts every migrated sheet into the base fixed/title header', () => {
    for (const path of MIGRATED) {
      const source = read(path)
      const count = path === 'components/comics/ComicReader.vue' ? 2 : 1
      expect(source.match(/header-mode="fixed"/g), path).toHaveLength(count)
      expect(source.match(/header-layout="title"/g), path).toHaveLength(count)
      expect(source, path).not.toContain(':cancel=')
    }
  })

  it('keeps real actions as the action pill', () => {
    for (const path of [
      'components/ebooks/EditionChoiceSheet.vue',
      'components/errors/DetailSheet.vue',
      'components/room/ReportSheet.vue',
      'components/series/EditSheet.vue',
      'components/shell/NameSheet.vue',
    ]) {
      const source = read(path)
      expect(source, path).toContain(':action=')
      expect(source, path).toContain('@action=')
    }
  })

  it('drops close-only Done on What’s new and the Notes menu', () => {
    const whatsNew = read('components/shell/WhatsNewSheet.vue')
    expect(whatsNew).not.toContain(':action=')
    expect(whatsNew).not.toContain('@action=')
    const notes = read('pages/notes/[book]/index.vue')
    const menu = notes.slice(notes.indexOf('testid="notes.menu"') - 240, notes.indexOf('testid="notes.menu"') + 40)
    expect(menu).toContain('header-mode="fixed"')
    expect(menu).toContain('header-layout="title"')
    expect(menu).not.toContain(':action=')
    expect(menu).not.toContain('@action=')
  })

  it('gives the report sheet’s body Done its own test id beside the header close', () => {
    const report = read('components/room/ReportSheet.vue')
    expect(report).toContain('data-testid="`${prefix}.doneClose`"')
    expect(report).not.toContain('data-testid="`${prefix}.close`"')
  })

  it('mounts a lazy copy sheet closed first so its modal layer exists', () => {
    expect(read('components/ebooks/CopySheet.vue')).toContain('useOpenOnMount(')
  })
})
