import { readFileSync } from 'node:fs'

const baselineUrl = new URL('../eslint-suppressions.json', import.meta.url)
let baseline

try {
  baseline = JSON.parse(readFileSync(baselineUrl, 'utf8'))
} catch (error) {
  console.error(`Cannot read eslint-suppressions.json: ${error.message}`)
  process.exit(1)
}

if (typeof baseline !== 'object' || baseline === null || Array.isArray(baseline)) {
  console.error('eslint-suppressions.json must contain a JSON object.')
  process.exit(1)
}

const entries = Object.keys(baseline)
if (entries.length > 0) {
  console.error(
    `eslint-suppressions.json must stay empty, but has ${entries.length} file entry(ies). `
    + 'Fix the violation instead of suppressing it.',
  )
  process.exit(1)
}
