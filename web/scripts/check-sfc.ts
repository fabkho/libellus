// Compile every given .vue file (or all of app/ by default) with the Vue SFC compiler:
// script setup, template and scoped styles. Fast syntax gate without a full typecheck.
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { compileScript, compileStyle, compileTemplate, parse } from 'vue/compiler-sfc'

const web = resolve(import.meta.dirname, '..')
const fs = {
  fileExists: (file: string) => existsSync(file),
  readFile: (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : undefined),
  realpath: (file: string) => realpathSync(file),
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, out)
    else if (entry.name.endsWith('.vue')) out.push(path)
  }
  return out
}

const args = process.argv.slice(2)
for (const arg of args) {
  if (!arg.endsWith('.vue')) {
    console.error(`check:sfc: not a .vue file: ${arg}`)
    process.exit(1)
  }
}
const files = args.length ? args.map(a => resolve(process.cwd(), a)) : walk(join(web, 'app'))

let failed = 0
for (const file of files) {
  if (!file.endsWith('.vue')) continue
  const source = readFileSync(file, 'utf8')
  const label = relative(web, file)
  const errors: string[] = []
  const id = 'data-v-' + Buffer.from(label).toString('hex').slice(0, 8)
  try {
    const { descriptor, errors: parseErrors } = parse(source, { filename: file })
    for (const e of parseErrors) errors.push(String(e))
    if (descriptor.script || descriptor.scriptSetup) {
      try {
        compileScript(descriptor, { id, fs })
      } catch (e) {
        errors.push(`script: ${(e as Error).message}`)
      }
    }
    if (descriptor.template) {
      const r = compileTemplate({ source: descriptor.template.content, filename: file, id })
      for (const e of r.errors) errors.push(`template: ${typeof e === 'string' ? e : (e as Error).message}`)
    }
    for (const style of descriptor.styles) {
      const r = compileStyle({ source: style.content, filename: file, id, scoped: style.scoped })
      for (const e of r.errors) errors.push(`style: ${typeof e === 'string' ? e : (e as Error).message}`)
    }
  } catch (e) {
    errors.push((e as Error).message)
  }
  if (errors.length) {
    failed++
    console.error(`✗ ${label}`)
    for (const e of errors) console.error(`  ${e}`)
  }
}
if (failed) {
  console.error(`check:sfc: ${failed} file(s) failed`)
  process.exit(1)
}
console.log(`check:sfc: ${files.length} file(s) compiled`)
