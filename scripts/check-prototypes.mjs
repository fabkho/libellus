#!/usr/bin/env node
// Prototype guardrail for tracked docs/prototypes/** files:
//   - CSS/HTML never load network resources: no external @import, no http(s)
//     url(...), no external resource attributes in HTML (link/script/img/...)
//   - JavaScript is syntax-checked with `node --check`. A .js file that is a
//     browser-only ES module inside a CommonJS-less directory is first rejected
//     by node --check as CJS; it is re-checked as an ES module via stdin
//     (`node --input-type=module --check`) instead of being reported as broken.
//   - tokens.css copies that declare the same origin header must stay identical.
//
// Scope: tracked docs/prototypes/** only (`git ls-files -z`) plus explicit path
// arguments. Never inspects untracked prototype WIP by default.
//
// Usage: node scripts/check-prototypes.mjs [path ...]

import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const root = path.resolve(process.cwd())
const errors = []
const stats = { html: 0, css: 0, js: 0, tokens: 0 }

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
    console.error(`check-prototypes: git ls-files failed: ${err.message}`)
    process.exit(2)
  }
}

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function relPath(abs) {
  return toPosix(path.relative(root, abs))
}

function report(abs, line, message) {
  errors.push(`${relPath(abs)}:${line}: ${message}`)
}

function lineOf(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i += 1) if (text[i] === '\n') line += 1
  return line
}

// Replace comments with spaces, preserving line breaks so indices map to lines.
function stripComments(text, kind) {
  const out = text.split('')
  let i = 0
  if (kind === 'css') {
    while (i < out.length) {
      if (out[i] === '/' && out[i + 1] === '*') {
        out[i] = ' '
        out[i + 1] = ' '
        i += 2
        while (i < out.length && !(out[i] === '*' && out[i + 1] === '/')) {
          if (out[i] !== '\n') out[i] = ' '
          i += 1
        }
        if (i < out.length) {
          out[i] = ' '
          out[i + 1] = ' '
          i += 2
        }
      } else {
        i += 1
      }
    }
  } else if (kind === 'html') {
    while (i < out.length) {
      if (out[i] === '<' && out.slice(i, i + 4).join('') === '<!--') {
        out[i] = ' '
        out[i + 1] = ' '
        out[i + 2] = ' '
        i += 4
        while (i < out.length && out.slice(i, i + 3).join('') !== '-->') {
          if (out[i] !== '\n') out[i] = ' '
          i += 1
        }
        if (i < out.length) {
          out[i] = ' '
          out[i + 1] = ' '
          out[i + 2] = ' '
          i += 3
        }
      } else {
        i += 1
      }
    }
  }
  return out.join('')
}

function isExternalUrl(url) {
  const v = url.trim().replace(/^['"]|['"]$/g, '')
  return /^(?:https?:)?\/\//i.test(v)
}

function checkCssText(text, abs) {
  // @import rules, with or without url(...) and quotes.
  const importRe = /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^'")\s;]+))/gi
  let m
  while ((m = importRe.exec(text))) {
    const url = m[1] ?? m[2] ?? m[3]
    if (isExternalUrl(url)) {
      report(abs, lineOf(text, m.index), `external @import: ${url}`)
    }
  }
  // Every url(...) outside an @import (already handled above, skip duplicates).
  const urlRe = /url\(\s*(['"]?)([^'")\s]+)\1\s*\)/gi
  while ((m = urlRe.exec(text))) {
    if (isExternalUrl(m[2])) {
      const line = lineOf(text, m.index)
      if (/@import\s*$/i.test(text.slice(Math.max(0, m.index - 40), m.index))) continue
      report(abs, line, `external url(): ${m[2]}`)
    }
  }
}

function checkHtml(text, abs) {
  // CSS in <style> blocks and inline style attributes still may not fetch.
  checkCssText(stripComments(text, 'css'), abs)
  // Resource-loading attributes on tags (anchors are navigations, not resources).
  const tagRe = /<(link|script|img|iframe|source|video|audio|embed|object|track|input)\b([^>]*)>/gi
  let m
  while ((m = tagRe.exec(text))) {
    const attrs = m[2]
    const attrRe = /\b(?:src|href|poster|data|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
    let a
    while ((a = attrRe.exec(attrs))) {
      const value = a[1] ?? a[2] ?? a[3] ?? ''
      // link href is a resource only for stylesheet/icon/preload roles; a plain
      // link to an external page is navigation, not a network resource load.
      if (m[1].toLowerCase() === 'link') {
        const relMatch = attrs.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
        const rel = (relMatch && (relMatch[1] ?? relMatch[2] ?? relMatch[3])) || ''
        if (!/\b(stylesheet|icon|preload|modulepreload|manifest|prefetch)\b/i.test(rel)) continue
      }
      if (value.split(',').some(part => isExternalUrl(part.trim().split(/\s+/)[0]))) {
        report(abs, lineOf(text, m.index + 1 + a.index), `external resource in <${m[1]}>: ${value}`)
      }
    }
  }
}

function checkJs(abs) {
  const first = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' })
  if (first.status === 0) return
  const stderr = first.stderr || ''
  const detail = text => {
    const lines = text.trim().split('\n').map(line => line.trim()).filter(Boolean)
    return lines.find(line => /^SyntaxError:/.test(line)) || lines.at(-1) || 'node --check failed'
  }
  // Browser-only ES module in a directory without "type": "module": Node 24
  // auto-detects most of them, but a file with only import/export or browser
  // grammar can still fail the CJS parse. Validate its syntax as a module.
  const source = fs.readFileSync(abs, 'utf8')
  if (
    /Cannot use import statement outside a module|Unexpected token 'export'|Cannot use 'import\.meta' outside a module/i.test(
      stderr,
    )
  ) {
    const second = spawnSync(process.execPath, ['--input-type=module', '--check'], {
      input: source,
      encoding: 'utf8',
      cwd: path.dirname(abs),
    })
    if (second.status === 0) return
    report(abs, 1, `JavaScript syntax error (as ES module): ${detail(second.stderr || '')}`)
    return
  }
  const lineMatch = stderr.match(/:(\d+)\n/)
  report(abs, lineMatch ? Number(lineMatch[1]) : 1, `JavaScript syntax error: ${detail(stderr)}`)
}

function collectExplicit(args) {
  const files = []
  for (const arg of args) {
    const abs = path.resolve(root, arg)
    if (!fs.existsSync(abs)) {
      console.error(`check-prototypes: no such path: ${arg}`)
      process.exit(2)
    }
    const stat = fs.statSync(abs)
    if (stat.isDirectory()) {
      const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) walk(full)
          else if (entry.isFile()) files.push(full)
        }
      }
      walk(abs)
    } else if (stat.isFile()) {
      files.push(abs)
    }
  }
  return [...new Set(files)]
}

const explicitArgs = process.argv.slice(2)
let files
if (explicitArgs.length > 0) {
  files = collectExplicit(explicitArgs)
} else {
  files = gitTracked(['docs/prototypes']).map(p => path.resolve(root, p))
}

const tokenGroups = new Map()
for (const abs of files) {
  if (!fs.existsSync(abs)) continue
  const ext = path.extname(abs).toLowerCase()
  if (ext === '.css') {
    stats.css += 1
    const text = stripComments(fs.readFileSync(abs, 'utf8'), 'css')
    checkCssText(text, abs)
    if (path.basename(abs) === 'tokens.css') {
      stats.tokens += 1
      const raw = fs.readFileSync(abs, 'utf8')
      const header = (raw.match(/^\/\*[\s\S]*?\*\//) || [''])[0].trim()
      if (header) {
        const key = header
        if (!tokenGroups.has(key)) tokenGroups.set(key, [])
        tokenGroups.get(key).push({ abs, raw })
      }
    }
  } else if (ext === '.html') {
    stats.html += 1
    const text = stripComments(fs.readFileSync(abs, 'utf8'), 'html')
    checkHtml(text, abs)
  } else if (ext === '.js' || ext === '.cjs' || ext === '.mjs') {
    stats.js += 1
    checkJs(abs)
  }
}

// Duplicate tokens.css copies with the same copied-from header must match.
for (const group of tokenGroups.values()) {
  if (group.length < 2) continue
  const [first, ...rest] = group.sort((a, b) => relPath(a.abs).localeCompare(relPath(b.abs)))
  for (const other of rest) {
    if (other.raw !== first.raw) {
      report(
        other.abs,
        1,
        `tokens.css copy differs from ${relPath(first.abs)} despite the same origin header`,
      )
    }
  }
}

if (errors.length > 0) {
  for (const err of errors) console.error(err)
  console.error(`check-prototypes: ${errors.length} error(s)`)
  process.exit(1)
}
console.log(
  `check-prototypes: ${stats.html} HTML, ${stats.css} CSS (${stats.tokens} tokens.css), ${stats.js} JS files clean`,
)
