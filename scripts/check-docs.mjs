#!/usr/bin/env node
// Markdown guardrail for tracked documentation:
//   - fenced code blocks are balanced (backticks or tildes, matching length)
//   - GFM tables keep a consistent column count (escaped pipes and inline code
//     spans do not split cells)
//   - relative Markdown links/images point to existing files, and a #fragment
//     on a tracked .md target matches a GitHub-style heading slug
//
// Scope: tracked Markdown files (`git ls-files -z '*.md'`) plus explicit path
// arguments. Untracked WIP is never inspected by the default scope.
//
// Usage: node scripts/check-docs.mjs [path ...]

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const root = path.resolve(process.cwd())
const errors = []
let inspected = 0

function gitTracked(args) {
  try {
    return execFileSync('git', ['ls-files', '-z', ...args], {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
    })
      .toString()
      .split('\0')
      .filter(Boolean)
  } catch (err) {
    console.error(`check-docs: git ls-files failed: ${err.message}`)
    process.exit(2)
  }
}

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function relPath(abs) {
  return toPosix(path.relative(root, abs))
}

function report(rel, line, message) {
  errors.push(`${rel}:${line}: ${message}`)
}

const trackedMarkdown = gitTracked(['*.md'])
const trackedMarkdownSet = new Set(trackedMarkdown)

function collectExplicit(args) {
  const files = []
  for (const arg of args) {
    const abs = path.resolve(root, arg)
    if (!fs.existsSync(abs)) {
      console.error(`check-docs: no such path: ${arg}`)
      process.exit(2)
    }
    const stat = fs.statSync(abs)
    if (stat.isDirectory()) {
      const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) walk(full)
          else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) files.push(full)
        }
      }
      walk(abs)
    } else if (stat.isFile()) {
      files.push(abs)
    }
  }
  return [...new Set(files)]
}

function maskInlineCode(line) {
  const out = line.split('')
  let i = 0
  while (i < out.length) {
    if (out[i] === '\\') {
      i += 2
      continue
    }
    if (out[i] !== '`') {
      i += 1
      continue
    }
    let run = 1
    while (out[i + run] === '`') run += 1
    let j = i + run
    let close = -1
    while (j < out.length) {
      if (out[j] === '`') {
        let other = 1
        while (out[j + other] === '`') other += 1
        if (other === run) {
          close = j
          break
        }
        j += other
      } else {
        j += 1
      }
    }
    if (close === -1) {
      i += run
      continue
    }
    for (let k = i; k < close + run; k += 1) out[k] = ' '
    i = close + run
  }
  return out.join('')
}

function fenceClose(line, fence) {
  const m = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)
  return Boolean(m && m[1][0] === fence.char && m[1].length >= fence.len)
}

function scanFences(lines, rel) {
  const hidden = new Array(lines.length).fill(false)
  let open = null
  let comment = false
  let indented = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (open) {
      hidden[i] = true
      if (fenceClose(line, open)) open = null
      continue
    }
    if (comment) {
      hidden[i] = true
      if (line.includes('-->')) comment = false
      continue
    }
    if (line.includes('<!--')) {
      hidden[i] = true
      if (!line.includes('-->')) comment = true
      continue
    }
    if (indented) {
      if (line.trim() === '' || /^(?: {4}|\t)/.test(line)) {
        hidden[i] = true
        continue
      }
      indented = false
    }
    if ((i === 0 || lines[i - 1].trim() === '') && /^(?: {4}|\t)/.test(line)) {
      indented = true
      hidden[i] = true
      continue
    }
    const m = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (!m) continue
    // CommonMark: a backtick fence's info string may not contain a backtick.
    if (m[1][0] === '`' && m[2].includes('`')) continue
    hidden[i] = true
    open = { char: m[1][0], len: m[1].length, line: i + 1 }
  }
  if (open) {
    report(rel, open.line, `unclosed fenced code block (${open.char.repeat(open.len)})`)
  }
  return hidden
}

function splitRow(line) {
  const s = line.trim()
  const parts = []
  let cur = ''
  let hadPipe = false
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]
    if (c === '\\') {
      // An odd number of backslashes escapes the pipe.
      let slashes = 1
      while (s[i + slashes] === '\\') slashes += 1
      if (s[i + slashes] === '|' && slashes % 2 === 1) {
        cur += '\\'.repeat(slashes - 1) + '|'
        i += slashes
        continue
      }
      cur += '\\'.repeat(slashes)
      i += slashes - 1
      continue
    }
    if (c === '|') {
      parts.push(cur)
      cur = ''
      hadPipe = true
      continue
    }
    cur += c
  }
  parts.push(cur)
  if (s.startsWith('|')) parts.shift()
  if (s.endsWith('|') && !/\\\|$/.test(s.replace(/\\\\/g, ''))) parts.pop()
  return { cells: parts.map(p => p.trim()), hasPipe: hadPipe }
}

function delimiterRow(line) {
  const { cells, hasPipe } = splitRow(line)
  if (!hasPipe || cells.length === 0) return null
  return cells.every(c => /^:?-+:?$/.test(c)) ? cells : null
}

function checkTables(lines, fenceHidden, rel) {
  for (let i = 1; i < lines.length; i += 1) {
    if (fenceHidden[i]) continue
    const delim = delimiterRow(lines[i])
    if (!delim) continue
    if (fenceHidden[i - 1] || lines[i - 1].trim() === '') continue
    const header = splitRow(lines[i - 1])
    if (!header.hasPipe && header.cells.length < 2) continue
    if (header.cells.length !== delim.length) {
      report(
        rel,
        i + 1,
        `table separator has ${delim.length} columns, header (line ${i}) has ${header.cells.length}`,
      )
    }
    const expected = header.cells.length
    let j = i + 1
    while (j < lines.length) {
      if (fenceHidden[j]) break
      if (lines[j].trim() === '') break
      const row = splitRow(lines[j])
      if (!row.hasPipe) break
      if (row.cells.length !== expected) {
        report(
          rel,
          j + 1,
          `table row has ${row.cells.length} columns, expected ${expected} (header line ${i})`,
        )
      }
      j += 1
    }
    i = j - 1
  }
}

function githubSlug(text) {
  let s = text.trim()
  // Strip inline markup that GitHub's rendered heading would not keep.
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  s = s.replace(/<[^>]+>/g, '')
  s = s.replace(/`/g, '')
  s = s.toLowerCase()
  // GitHub slugger keeps letters, numbers, marks, spaces, hyphens and underscores,
  // drops all other punctuation (including arrows), then spaces become hyphens.
  s = s.replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
  s = s.replace(/ /g, '-')
  return s
}

function headingAnchors(lines, fenceHidden) {
  const used = new Set()
  const add = (text) => {
    const base = githubSlug(text)
    if (!base) return
    let slug = base
    let n = 1
    while (used.has(slug)) slug = `${base}-${n++}`
    used.add(slug)
  }
  for (let i = 0; i < lines.length; i += 1) {
    if (fenceHidden[i]) continue
    const m = lines[i].match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/)
    if (m) {
      add((m[2] || '').replace(/[ \t]+#+[ \t]*$/, ''))
      continue
    }
    if (
      i + 1 < lines.length &&
      lines[i].trim() !== '' &&
      !fenceHidden[i + 1] &&
      /^ {0,3}(=+|-+)[ \t]*$/.test(lines[i + 1])
    ) {
      add(lines[i].trim())
    }
  }
  return used
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// Parse an inline link destination starting at s[openIdx] === '('.
function parseDestination(s, openIdx) {
  let i = openIdx + 1
  while (i < s.length && /[ \t]/.test(s[i])) i += 1
  let dest = ''
  if (s[i] === '<') {
    i += 1
    while (i < s.length && s[i] !== '>') {
      if (s[i] === '\\' && i + 1 < s.length) {
        dest += s[i + 1]
        i += 2
      } else {
        dest += s[i]
        i += 1
      }
    }
    if (s[i] !== '>') return null
    i += 1
  } else {
    let depth = 0
    while (i < s.length) {
      const c = s[i]
      if (c === '\\' && i + 1 < s.length) {
        dest += s[i + 1]
        i += 2
        continue
      }
      if (/[ \t]/.test(c)) break
      if (c === '(') {
        depth += 1
        dest += c
        i += 1
        continue
      }
      if (c === ')') {
        if (depth === 0) break
        depth -= 1
        dest += c
        i += 1
        continue
      }
      dest += c
      i += 1
    }
  }
  while (i < s.length && /[ \t]/.test(s[i])) i += 1
  if (s[i] === ')') return { dest, end: i }
  // Optional title: "...", '...' or (...)
  const quote = s[i]
  if (quote === '"' || quote === "'" || quote === '(') {
    const closeChar = quote === '(' ? ')' : quote
    i += 1
    while (i < s.length && s[i] !== closeChar) {
      if (s[i] === '\\' && i + 1 < s.length) i += 2
      else i += 1
    }
    if (s[i] !== closeChar) return null
    i += 1
    while (i < s.length && /[ \t]/.test(s[i])) i += 1
    if (s[i] === ')') return { dest, end: i }
  }
  return null
}

const anchorCache = new Map()

function anchorsFor(abs, rel) {
  if (anchorCache.has(abs)) return anchorCache.get(abs)
  const raw = fs.readFileSync(abs, 'utf8')
  const lines = raw.split(/\r?\n/)
  const fenceHidden = scanFences(lines, rel)
  const anchors = headingAnchors(lines, fenceHidden)
  anchorCache.set(abs, anchors)
  return anchors
}

function checkLinks(lines, fenceHidden, inlineLines, abs, rel) {
  for (let lineNo = 0; lineNo < lines.length; lineNo += 1) {
    if (fenceHidden[lineNo]) continue
    const s = inlineLines[lineNo]
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === '\\') {
        i += 1
        continue
      }
      if (s[i] !== '[') continue
      // Find the matching ']' (nested brackets are possible, e.g. an image in a link).
      let depth = 1
      let j = i + 1
      while (j < s.length) {
        if (s[j] === '\\') {
          j += 2
          continue
        }
        if (s[j] === '[') depth += 1
        else if (s[j] === ']') {
          depth -= 1
          if (depth === 0) break
        }
        j += 1
      }
      if (depth !== 0 || s[j + 1] !== '(') continue
      const parsed = parseDestination(s, j + 1)
      if (!parsed) continue
      const dest = parsed.dest.trim()
      if (!dest) continue // empty destination: same page / not a link
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(dest) || dest.startsWith('//')) continue
      // Root-absolute paths are site paths, not repository-relative links.
      if (dest.startsWith('/')) continue

      let pathPart = dest
      let fragment = ''
      const hash = pathPart.indexOf('#')
      if (hash !== -1) {
        fragment = pathPart.slice(hash + 1)
        pathPart = pathPart.slice(0, hash)
      }
      const query = pathPart.indexOf('?')
      if (query !== -1) pathPart = pathPart.slice(0, query)
      const decodedPath = safeDecode(pathPart)

      const targetAbs = decodedPath ? path.resolve(path.dirname(abs), decodedPath) : abs
      const displayTarget = decodedPath || relPath(abs)
      const targetRel = relPath(targetAbs)
      if (targetRel.startsWith('../') || targetRel === '..') {
        report(rel, lineNo + 1, `link escapes the repository: ${dest}`)
        continue
      }
      if (!fs.existsSync(targetAbs)) {
        report(rel, lineNo + 1, `link target does not exist: ${displayTarget}`)
        continue
      }

      if (fragment && targetAbs.toLowerCase().endsWith('.md')) {
        const isTrackedTarget = trackedMarkdownSet.has(targetRel)
        if (isTrackedTarget || targetAbs === abs) {
          const anchors = anchorsFor(targetAbs, targetRel)
          const wanted = safeDecode(fragment)
          if (!anchors.has(wanted)) {
            report(
              rel,
              lineNo + 1,
              `anchor #${fragment} not found in ${targetRel}`,
            )
          }
        }
      }
    }
  }
}

function checkFile(abs, explicit) {
  const rel = relPath(abs)
  const raw = fs.readFileSync(abs, 'utf8')
  const lines = raw.split(/\r?\n/)
  inspected += 1
  const fenceHidden = scanFences(lines, rel)
  const inlineLines = lines.map((line, i) => (fenceHidden[i] ? '' : maskInlineCode(line)))
  checkTables(lines, fenceHidden, rel)
  checkLinks(lines, fenceHidden, inlineLines, abs, rel)
}

const explicitArgs = process.argv.slice(2)
let files
if (explicitArgs.length > 0) {
  files = collectExplicit(explicitArgs)
} else {
  files = trackedMarkdown.map(p => path.resolve(root, p))
}

for (const abs of files) checkFile(abs, explicitArgs.length > 0)

if (errors.length > 0) {
  for (const err of errors) console.error(err)
  console.error(`check-docs: ${errors.length} error(s) in ${inspected} Markdown file(s)`)
  process.exit(1)
}
console.log(`check-docs: ${inspected} Markdown file(s) clean`)
