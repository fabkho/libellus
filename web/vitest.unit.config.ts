import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'
import { plugins, resolve } from './vitest.shared.ts'
import { resolvePath } from './vitest.shared.ts'

// Stack-free suite (no globalSetup): shared aliases/transforms from vitest.shared.ts.
// Stack-backed tests are excluded by scanning their imports; run one file with
// `pnpm test:unit tests/book-status.test.ts`.
process.env.LIBELLUS_TEST_RUN ??= randomUUID().slice(0, 8)

const testsDir = resolvePath('./tests')
const STACK_TEST = /support\/(stack|member|buddy|progressDays|global-setup)|@supabase\/supabase-js|from ['"]pg['"]|execFileSync\([^)]*supabase|supabase status|process\.env\.SUPABASE_|serviceRoleKey|\bstack\.(url|anonKey|dbUrl|mailUrl)/
const withoutTypeImports = (source) =>
  source.replace(/^import\s+type\b[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*$/gm, '')
const stackTests = readdirSync(testsDir)
  .filter(file => file.endsWith('.test.ts') && STACK_TEST.test(withoutTypeImports(readFileSync(join(testsDir, file), 'utf8'))))
  .map(file => `tests/${file}`)

export default defineConfig({
  plugins,
  resolve,
  test: {
    server: { deps: { inline: [/@supabase\/supabase-js/] } },
    include: ['tests/**/*.test.ts'],
    exclude: stackTests,
    environment: 'node',
    env: { LIBELLUS_TEST_RUN: process.env.LIBELLUS_TEST_RUN },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
