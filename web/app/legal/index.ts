import { IMPRINT_ENABLED } from './config'
import { DELETION } from './deletion'
import { IMPRINT } from './imprint'
import { PRIVACY } from './privacy'
import type { LegalBlock, LegalDocument, LegalLang, LegalPage } from './types'
import { LEGAL_LANGS } from './types'
import { placeholdersIn } from '../utils/legalInline'

/** Both texts stay in the repository; only the enabled ones are pages (`IMPRINT_ENABLED`, legal/config.ts). The deletion page is always on: Google Play and the privacy notice link it. */
export const LEGAL_DOCUMENTS: Record<LegalPage, LegalDocument> = { privacy: PRIVACY, deletion: DELETION, imprint: IMPRINT }
export const ACTIVE_DOCUMENTS: Partial<Record<LegalPage, LegalDocument>> = IMPRINT_ENABLED ? LEGAL_DOCUMENTS : { privacy: PRIVACY, deletion: DELETION }
/** The text's language: `?lang=` when it names one, else the first of `languages` when German, else English (the page passes the app's language: German app, German text). */
export function legalLangOf(query: unknown, languages: readonly string[]): LegalLang {
  const asked = Array.isArray(query) ? query[0] : query
  if (typeof asked === 'string' && (LEGAL_LANGS as readonly string[]).includes(asked)) return asked as LegalLang
  return languages[0]?.toLowerCase().startsWith('de') ? 'de' : 'en'
}

const blockText = (block: LegalBlock): string[] => ('p' in block ? [block.p] : 'ul' in block ? block.ul : block.lines)

/** Every placeholder still in a document, in both languages, once each. */
export function placeholdersOf(document: LegalDocument): string[] {
  const texts = LEGAL_LANGS.flatMap((lang) => {
    const text = document[lang]
    return [text.title, text.lead, ...text.sections.flatMap((section) => [section.heading, ...section.blocks.flatMap(blockText)])]
  })
  return [...new Set(texts.flatMap(placeholdersIn))]
}

/** Every placeholder on the pages that are on: what docs/legal-checklist.md lists. */
export const allPlaceholders = (): string[] => [...new Set(Object.values(ACTIVE_DOCUMENTS).flatMap((document) => (document ? placeholdersOf(document) : [])))]
