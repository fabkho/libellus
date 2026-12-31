import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The helpers `defined`, `need` and `must` are Node-side test locals: a function passed to `evaluate`,
 * `addInitScript` or `waitForFunction` is serialized into the page and cannot see them. This guards every
 * Playwright file against that class (lint cleanups once swapped `!` inside page callbacks for them).
 */
const ROOT = fileURLToPath(new URL('../e2e', import.meta.url))
const CALLEE = /(?:^|[^\w$])\.?(evaluate|evaluateAll|evaluateHandle|addInitScript|waitForFunction|waitForSelector|\$eval|\$\$eval)\s*\(/g
const HELPER = /\b(defined|need|must)\s*\(/

const browserFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? browserFiles(path) : path.endsWith('.ts') ? [path] : []
  })

const skipString = (source: string, start: number): number => {
  const quote = source.charAt(start)
  for (let i = start + 1; i < source.length; i++) {
    if (source.charAt(i) === '\\') { i++; continue }
    if (quote === '`' && source.charAt(i) === '$' && source.charAt(i + 1) === '{') {
      let depth = 1
      i += 2
      while (i < source.length && depth > 0) {
        if (source.charAt(i) === '{') depth++
        else if (source.charAt(i) === '}') depth--
        i++
      }
      i--
      continue
    }
    if (source.charAt(i) === quote) return i + 1
  }
  return source.length
}

const firstArgument = (source: string, open: number): string => {
  let depth = 1
  let i = open + 1
  const start = i
  while (i < source.length && depth > 0) {
    const char = source.charAt(i)
    if (char === '"' || char === "'" || char === '`') { i = skipString(source, i); continue }
    if (char === '/' && source.charAt(i + 1) === '/') { while (i < source.length && source.charAt(i) !== '\n') i++; continue }
    if (char === '/' && source.charAt(i + 1) === '*') { i += 2; while (i < source.length && !(source.charAt(i) === '*' && source.charAt(i + 1) === '/')) i++; i += 2; continue }
    if ('([{'.includes(char)) depth++
    if (')]}'.includes(char)) depth--
    if (depth === 0 || (char === ',' && depth === 1)) return source.slice(start, i)
    i++
  }
  return source.slice(start)
}

const pageHelpers = (source: string): string[] => {
  const found: string[] = []
  for (const match of source.matchAll(CALLEE)) {
    const open = (match.index ?? 0) + match[0].length - 1
    const argument = firstArgument(source, open)
    const helper = HELPER.exec(argument)
    if (!helper) continue
    const line = source.slice(0, open + 1 + helper.index).split('\n').length
    found.push(`line ${line} in ${match[1]}: ${helper[0]}`)
  }
  return found
}

describe('e2e page callbacks', () => {
  it('never call the Node-side test helpers from code serialized into the browser', () => {
    const failures = browserFiles(ROOT).flatMap((file) =>
      pageHelpers(readFileSync(file, 'utf8')).map((failure) => `${file}: ${failure}`),
    )
    expect(failures).toEqual([])
  })
})
