#!/usr/bin/env node
/**
 * Google Play Developer API (androidpublisher v3) from the terminal (docs/ANDROID.md, "Uploading and
 * the listing through the Play Developer API"): the release upload and the store listing without the
 * console. Uses a Google Cloud service account (JSON key, kept outside the repo) that has access to
 * the app in Play Console. No dependencies: the service-account JWT is signed with node:crypto.
 *
 *   node scripts/upload-play.mjs release --track internal [--aab <file>] [--notes "…"] [--draft]
 *   node scripts/upload-play.mjs listing [--language en-US]
 *   node scripts/upload-play.mjs status
 *
 * Credentials: --key <file>, else $PLAY_SERVICE_ACCOUNT_JSON, else
 * ~/.config/betterreads-play/service-account.json. Add --dry-run to print what it would do.
 */
import { createSign } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const android = new URL('../', import.meta.url)
const root = new URL('../../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('twa-manifest.json', android), 'utf8'))
const PACKAGE = manifest.packageId
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`
const UPLOAD = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}`

// The store listing (docs/ANDROID.md, "Store listing"). Play's default listing language is en-US.
const LISTING = {
  title: 'BetterReads',
  shortDescription: 'Your books: what you want to read, what you are reading, what you have read.',
  fullDescription:
    'BetterReads keeps your reading quietly: the books you want to read, the one on your nightstand and everything you have finished, with the dates, your progress, your stars and your reviews. Find any book by title, author or ISBN (or scan its barcode), keep collections, see your year in reading. Light and dark, works offline, no ads, no tracking. BetterReads is invite-only: you need a code from someone who uses it.',
}
const IMAGES = [
  { type: 'icon', files: ['icon-512.png'] },
  { type: 'featureGraphic', files: ['feature-graphic.png'] },
  { type: 'phoneScreenshots', files: ['phone-1-home-dark.png', 'phone-2-library-dark.png', 'phone-3-book-dark.png', 'phone-4-search-dark.png', 'phone-5-home-light.png'] },
]

const argv = process.argv.slice(2)
const command = argv.shift() ?? 'status'
const flags = {}
while (argv.length) {
  const arg = argv.shift()
  if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`)
  const name = arg.slice(2)
  if (name === 'draft' || name === 'dry-run') flags[name] = true
  else flags[name] = argv.shift() ?? (() => { throw new Error(`${arg} needs a value`) })()
}
const DRY = Boolean(flags['dry-run'])

const keyPath = flags.key ?? process.env.PLAY_SERVICE_ACCOUNT_JSON ?? join(homedir(), '.config/betterreads-play/service-account.json')
const b64url = (value) => Buffer.from(value).toString('base64url')

async function accessToken() {
  const key = JSON.parse(readFileSync(keyPath, 'utf8'))
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(
    JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: key.token_uri ?? 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }),
  )}`
  const signature = Buffer.from(createSign('RSA-SHA256').update(unsigned).sign(key.private_key), 'base64').toString('base64url')
  const answer = await fetch(key.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  })
  const body = await answer.json().catch(() => ({}))
  if (!answer.ok || !body.access_token) throw new Error(`Token request failed (${answer.status}): ${body.error_description ?? body.error ?? 'no access_token'}`)
  return body.access_token
}

let token
async function api(method, url, { json, bytes, contentType, allow404 } = {}) {
  if (DRY) {
    console.log(`[dry-run] ${method} ${url.replace(/^https:\/\/[^/]+/, '')}`)
    return {}
  }
  const headers = { authorization: `Bearer ${token}` }
  let body
  if (json !== undefined) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(json)
  } else if (bytes !== undefined) {
    headers['content-type'] = contentType ?? 'application/octet-stream'
    body = bytes
  }
  const answer = await fetch(url, { method, headers, body })
  const text = await answer.text()
  if (answer.status === 404 && allow404) return {}
  if (!answer.ok) throw new Error(`${method} ${url}: ${answer.status} ${text.slice(0, 800)}`)
  return text ? JSON.parse(text) : {}
}

async function openEdit() {
  token = token ?? (DRY ? '' : await accessToken())
  const { id } = await api('POST', `${API}/edits`, { json: {} })
  return id
}
const commit = (id) => api('POST', `${API}/edits/${id}:commit`, { json: {} })

function findAab() {
  if (flags.aab) return flags.aab
  const dir = '/tmp/betterreads-android-release'
  const version = readFileSync(new URL('version.txt', root), 'utf8').trim()
  const named = join(dir, `betterreads-${version}-${manifest.appVersionCode}.aab`)
  if (existsSync(named)) return named
  if (!existsSync(dir)) throw new Error(`No AAB: ${dir} does not exist — run android/scripts/build-release.sh or pass --aab`)
  const aabs = readdirSync(dir).filter((f) => f.endsWith('.aab')).map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
  if (!aabs.length) throw new Error(`No .aab in ${dir} — run android/scripts/build-release.sh or pass --aab`)
  if (version !== manifest.appVersion) console.warn(`Note: version.txt is ${version}, the shell in android/ is ${manifest.appVersion}; using the newest AAB.`)
  return join(dir, aabs[0].f)
}

async function release() {
  const aab = findAab()
  const track = flags.track ?? 'internal'
  const status = flags.draft ? 'draft' : 'completed'
  const notes = flags.notes ?? `BetterReads ${manifest.appVersion} (${manifest.appVersionCode})`
  console.log(`Uploading ${aab} → track ${track} (${status})`)
  const id = await openEdit()
  const uploaded = await api('POST', `${UPLOAD}/edits/${id}/bundles?uploadType=media`, { bytes: readFileSync(aab), contentType: 'application/octet-stream' })
  const versionCode = uploaded.versionCode ?? manifest.appVersionCode
  const current = await api('GET', `${API}/edits/${id}/tracks/${track}`, { allow404: true })
  const releases = (current.releases ?? []).filter((r) => String(r.versionCode) !== String(versionCode))
  releases.unshift({
    name: `${manifest.appVersion} (${versionCode})`,
    versionCodes: [String(versionCode)],
    status,
    releaseNotes: [{ language: 'en-US', text: notes }],
  })
  await api('PUT', `${API}/edits/${id}/tracks/${track}`, { json: { track, releases } })
  await commit(id)
  console.log(`Done: versionCode ${versionCode} on track ${track}${DRY ? ' (dry run: nothing sent)' : ''}.`)
}

async function listing() {
  const language = flags.language ?? 'en-US'
  const dir = fileURLToPath(new URL('../../docs/play/', import.meta.url))
  const id = await openEdit()
  await api('PUT', `${API}/edits/${id}/listings/${language}`, { json: LISTING })
  for (const { type, files } of IMAGES) {
    await api('DELETE', `${API}/edits/${id}/listings/${language}/${type}`, { allow404: true })
    for (const file of files) {
      const path = join(dir, file)
      if (!existsSync(path)) throw new Error(`Missing image ${path}`)
      await api('POST', `${UPLOAD}/edits/${id}/listings/${language}/${type}?uploadType=media`, { bytes: readFileSync(path), contentType: 'image/png' })
    }
  }
  await commit(id)
  console.log(`Listing ${language} sent (title, descriptions, icon, feature graphic, ${IMAGES[2].files.length} screenshots)${DRY ? ' (dry run)' : ''}.`)
}

async function status() {
  token = token ?? (await accessToken())
  const { tracks = [] } = await api('GET', `${API}/tracks`)
  for (const track of tracks) {
    console.log(`${track.track}: ${(track.releases ?? []).map((r) => `${r.name ?? r.versionCodes?.join('/')} [${r.status}]`).join(', ') || '—'}`)
  }
}

if (command === 'release') await release()
else if (command === 'listing') await listing()
else if (command === 'status') await status()
else {
  console.error('Usage: upload-play.mjs release|listing|status [options] (see the header)')
  process.exit(2)
}
