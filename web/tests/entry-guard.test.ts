import { describe, expect, it } from 'vitest'
import { findComicInEntry, findComicInProseReader, findRealtimeInEntry } from '../entry-guard.config.ts'

/** The entry guard's walk (entry-guard.config.ts), on a bundle as Rollup hands it to `generateBundle`. */
const chunk = (fileName: string, over: Record<string, unknown> = {}) => ({ type: 'chunk', fileName, name: fileName.replace(/\..*$/, ''), isEntry: false, imports: [], modules: {}, ...over })
const bundle = (...chunks: ReturnType<typeof chunk>[]) => Object.fromEntries(chunks.map((c) => [c.fileName, c]))
const REAL = '/app/node_modules/.pnpm/@supabase+realtime-js@2.118.0/node_modules/@supabase/realtime-js/dist/module/index.js'

describe('the entry guard', () => {
  it('lets the stub through', () => {
    expect(findRealtimeInEntry(bundle(chunk('entry.js', { isEntry: true, modules: { '/app/web/app/data/realtimeStub.ts': {} } })))).toBeNull()
  })

  it('lets the real client through when only a dynamic import reaches it', () => {
    expect(findRealtimeInEntry(bundle(chunk('entry.js', { isEntry: true, dynamicImports: ['realtime.js'] }), chunk('realtime.js', { modules: { [REAL]: {} } })))).toBeNull()
  })

  it('fails on the real client inside the entry, and on one reached through static imports', () => {
    expect(findRealtimeInEntry(bundle(chunk('entry.js', { isEntry: true, modules: { [REAL]: {} } })))?.path).toEqual(['entry.js'])
    const nested = bundle(chunk('entry.js', { isEntry: true, imports: ['a.js'] }), chunk('a.js', { imports: ['realtime.js'] }), chunk('realtime.js', { modules: { [REAL]: {} } }))
    expect(findRealtimeInEntry(nested)?.path).toEqual(['entry.js', 'a.js', 'realtime.js'])
  })

  it('fails on the `realtime` chunk even when it is imported statically and holds nothing recognisable', () => {
    expect(findRealtimeInEntry(bundle(chunk('entry.js', { isEntry: true, imports: ['realtime.js'] }), chunk('realtime.js', { name: 'realtime' })))?.path).toEqual(['entry.js', 'realtime.js'])
  })
})


describe('the comic entry/reader guard', () => {
  const PDFJS = '/app/node_modules/.pnpm/pdfjs-dist@6.5.438/node_modules/pdfjs-dist/build/pdf.mjs'
  const PDF_FORMAT = '/app/packages/reader-engine/src/formats/pdf/index.ts'
  const PURE = '/app/packages/reader-engine/src/geometry.ts'

  it('allows the tiny pure contracts/geometry root and dynamic comic imports from entry', () => {
    expect(findComicInEntry(bundle(chunk('entry.js', { isEntry: true, modules: { [PURE]: {} } })))).toBeNull()
    const dynamic = bundle(
      chunk('entry.js', { isEntry: true, dynamicImports: ['comic-pdf.js'] }),
      chunk('comic-pdf.js', { modules: { [PDF_FORMAT]: {}, [PDFJS]: {} }, imports: ['other.js'] }),
      chunk('other.js', {}),
    )
    expect(findComicInEntry(dynamic)).toBeNull()
  })

  it('fails on comic implementation in the entry or reached through static imports, including under a generic chunk name', () => {
    expect(findComicInEntry(bundle(chunk('entry.js', { isEntry: true, modules: { [PDF_FORMAT]: {} } })))?.path).toEqual(['entry.js'])
    const nested = bundle(
      chunk('entry.js', { isEntry: true, imports: ['a.js'] }),
      chunk('a.js', { imports: ['Zz12_3-d.js'] }),
      chunk('Zz12_3-d.js', { modules: { [PDFJS]: {} } }),
    )
    expect(findComicInEntry(nested)?.path).toEqual(['entry.js', 'a.js', 'Zz12_3-d.js'])
    expect(findComicInEntry(bundle(chunk('entry.js', { isEntry: true, imports: ['comic-pdf-worker-Ab12_3-d.js'] }), chunk('comic-pdf-worker-Ab12_3-d.js', {})))?.path).toEqual(['entry.js', 'comic-pdf-worker-Ab12_3-d.js'])
  })

  it('fails when the prose ebook-reader closure statically reaches comic implementation or a comic chunk', () => {
    const prose = bundle(
      chunk('ebook-reader.Ab12_3-d.js', { name: 'ebook-reader', imports: ['a.js'] }),
      chunk('a.js', { imports: ['comic-pdf.Cd34_5-f.js'] }),
      chunk('comic-pdf.Cd34_5-f.js', { modules: { [PDF_FORMAT]: {} } }),
    )
    expect(findComicInProseReader(prose)?.path).toEqual(['ebook-reader.Ab12_3-d.js', 'a.js', 'comic-pdf.Cd34_5-f.js'])
    const viaModule = bundle(
      chunk('ebook-reader-entry.Ab12_3-d.js', { name: 'ebook-reader-entry', modules: { [PDFJS]: {} } }),
    )
    expect(findComicInProseReader(viaModule)?.path).toEqual(['ebook-reader-entry.Ab12_3-d.js'])
    const okProse = bundle(
      chunk('ebook-reader.Ab12_3-d.js', { name: 'ebook-reader', imports: ['foliate.js'] }),
      chunk('foliate.js', { modules: { '/app/reader/foliate-js/view.js': {} } }),
      chunk('comic-pdf.Cd34_5-f.js', { dynamicImports: ['x.js'], modules: { [PDF_FORMAT]: {} } }),
    )
    expect(findComicInProseReader(okProse)).toBeNull()
  })
})
