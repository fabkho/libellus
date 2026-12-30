#!/usr/bin/env tsx
// Writes (or checks) the generated CSP block of web/public/_headers from
// web/app/utils/csp.ts: one source of truth for the policy behind static answers and the
// `/r/` Pages Function.   pnpm csp:headers         rewrite the lines in the `/*` rule
//                            pnpm csp:headers --check  exit 1 when the file is stale
// The rest of `_headers` is hand-written; only the `Reporting-Endpoints` and
// `Content-Security-Policy-Report-Only` lines inside the catch-all `/*` rule are generated.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CSP_HEADERS } from '../app/utils/csp.ts'

const headersFile = fileURLToPath(new URL('../public/_headers', import.meta.url))
const lines = readFileSync(headersFile, 'utf8').split('\n')
const start = lines.findIndex((line) => line.trim() === '/*')
if (start < 0) {
  console.error(`csp:headers: the /* rule was not found in ${headersFile}`)
  process.exit(1)
}
let end = start + 1
while (end < lines.length && /^[ \t]+\S/.test(lines[end] ?? '')) end++
const names = Object.keys(CSP_HEADERS)
const kept = lines.slice(start + 1, end).filter((line) => !names.some((name) => line.trim().startsWith(`${name}:`)))
const generated = names.map((name) => `  ${name}: ${CSP_HEADERS[name as keyof typeof CSP_HEADERS]}`)
const next = [...lines.slice(0, start + 1), ...kept, ...generated, ...lines.slice(end)].join('\n')

if (process.argv.includes('--check')) {
  if (next !== lines.join('\n')) {
    console.error('csp:headers: web/public/_headers is stale; run `pnpm csp:headers` from web/')
    process.exit(1)
  }
  console.log('csp:headers: web/public/_headers matches web/app/utils/csp.ts')
} else if (next !== lines.join('\n')) {
  writeFileSync(headersFile, next)
  console.log('csp:headers: updated web/public/_headers')
} else {
  console.log('csp:headers: web/public/_headers is already in sync')
}
