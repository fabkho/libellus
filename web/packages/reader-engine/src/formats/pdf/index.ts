/**
 * `@libellus/reader-engine/pdf` — lazy PDF format adapter.
 * Imports PDF.js dynamically and starts the package-owned module worker; never imported from the
 * package root.
 */
import type { FormatAdapter, LocalBytes } from '../../types'
import { createPdfAdapter } from './adapter'
import { createBrowserPdfRuntime } from './runtime'

export const pdfAdapter: FormatAdapter<LocalBytes> = createPdfAdapter(createBrowserPdfRuntime())

export default pdfAdapter
