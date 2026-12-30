import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { appEnv } from '../e2e/appEnv'
import {
  builtComicManifest,
  clearComicCaches,
  closeComic,
  comicCacheState,
  comicRecords,
  localFiles,
  localPlace,
  openBook,
  openComic,
  pdf,
  pdfFixture,
  pickFile,
  placeKey,
  shelveReading,
  showControls,
} from '../e2e/comicsRelease'
import { test as flows } from '../e2e/fixtures'
import { recordedApple, signedIn } from '../e2e/support'
import type { LibraryEntry } from '../app/data/library'

/**
 * Manga V1 two-build service-worker gate, Chromium, on two real generated static
 * builds A -> B served atomically on one loopback origin by the Pages-like server.
 * Build A and B are made with `pnpm e2e:build`, A moved to `.output-e2e-update-a`
 * and B kept in `.output-e2e` (docs/TESTING.md, "PWA update two-build gate"). The
 * fixture overlays Build A's retained `_nuxt` JS/CSS/WASM files onto B like Pages'
 * asset carry (docs/HOSTING.md, "Recent assets across deploys").
 *
 *   cd web
 *   rm -rf .output-e2e-update-a && mv .output-e2e .output-e2e-update-a
 *   pnpm e2e:build
 *   pnpm exec playwright test -c e2e-update/playwright.config.ts
 */
const output = (name: string) => fileURLToPath(new URL(`../${name}/public`, import.meta.url))
const buildA = process.env.LIBELLUS_UPDATE_BUILD_A ? resolve(process.env.LIBELLUS_UPDATE_BUILD_A) : output('.output-e2e-update-a')
const buildB = process.env.LIBELLUS_UPDATE_BUILD_B ? resolve(process.env.LIBELLUS_UPDATE_BUILD_B) : output('.output-e2e')

const buildId = async (root: string): Promise<string> => JSON.parse(await readFile(join(root, '_nuxt/builds/latest.json'), 'utf8')).id

type ServiceWorkerState = { waiting: string | null; controller: string | null; registrations: number; needRefresh: boolean }
type NuxtWindow = Window & { __NUXT__?: { config?: { app?: { buildId?: string } } } }
const running = (page: Page) => page.evaluate(() => (window as NuxtWindow).__NUXT__?.config?.app?.buildId)
const workerState = (page: Page) => page.evaluate(async (): Promise<ServiceWorkerState> => {
  const root = document.getElementById('__nuxt') as (HTMLElement & {
    __vue_app__?: { config: { globalProperties: { $pwa?: { needRefresh: boolean } } } }
  }) | null
  const registrations = await navigator.serviceWorker.getRegistrations()
  return {
    waiting: registrations[0]?.waiting?.state ?? null,
    controller: navigator.serviceWorker.controller?.state ?? null,
    registrations: registrations.length,
    needRefresh: root?.__vue_app__?.config.globalProperties.$pwa?.needRefresh === true,
  }
})

/** Keep hashed `_nuxt` JS/CSS/WASM/font files from A that B does not emit, as Pages asset carry does. */
async function carryOldAssets(from: string, to: string): Promise<void> {
  const keep = /\.(?:js|css|wasm|woff2?)$/
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const src = join(dir, entry.name)
      const rel = relative(from, src)
      const dest = join(to, rel)
      if (entry.isDirectory()) {
        await mkdir(dest, { recursive: true })
        await walk(src)
      } else if (entry.isFile() && keep.test(entry.name)) {
        try {
          await stat(dest)
        } catch {
          await cp(src, dest)
        }
      }
    }
  }
  const nuxt = join(from, '_nuxt')
  try {
    await stat(nuxt)
    await walk(nuxt)
  } catch {
    // no static chunks
  }
}

const test = flows.extend<{ deploy: { ids: [string, string]; updateFrom: (page: Page) => Promise<void> } }>({
  deploy: async ({ baseURL }, use) => {
    const ids = await Promise.all([buildId(buildA), buildId(buildB)])
    expect(ids[0]).not.toBe(ids[1])
    const dir = await mkdtemp(join(tmpdir(), 'libellus-pwa-update-comics-'))
    const live = join(dir, 'live')
    const overlay = join(dir, 'build-b-with-retained-a')
    const port = new URL(must(baseURL)).port
    let server: ReturnType<typeof spawn> | undefined
    try {
      // B plus the hashed `_nuxt` files Pages asset carry keeps from A.
      await cp(buildB, overlay, { recursive: true })
      await carryOldAssets(buildA, overlay)
      await symlink(buildA, live, 'dir')
      const child = spawn(process.execPath, [fileURLToPath(new URL('../e2e/serve.mjs', import.meta.url)), port], {
        env: { ...appEnv(), LIBELLUS_SERVE_ROOT: live, LIBELLUS_SERVE_HOST: '127.0.0.1' },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      server = child
      await new Promise<void>((ready, reject) => {
        child.once('error', reject)
        child.once('exit', (code) => reject(new Error(`Update fixture exited (${code})`)))
        must(child.stdout).once('data', () => ready())
      })
      await use({
        ids,
        async updateFrom(page: Page) {
          const next = join(dir, 'next')
          await symlink(overlay, next, 'dir')
          await rename(next, live)
          await page.evaluate(async () => {
            const registration = await navigator.serviceWorker.getRegistration()
            if (!registration) throw new Error('No service worker registration')
            await registration.update()
          })
        },
      })
    } finally {
      if (server?.pid && server.exitCode === null && server.signalCode === null) {
        const exited = once(server, 'exit')
        server.kill()
        await exited
      }
      await rm(dir, { recursive: true, force: true })
    }
  },
})

test.use({ chunksMayBeMissing: true })

async function openUnderA(seed: Page, id: string) {
  await expect.poll(() => workerState(seed)).toMatchObject({ controller: 'activated', waiting: null, registrations: 1 })
  const page = await seed.context().newPage()
  expect((await page.goto('/'))?.fromServiceWorker()).toBe(true)
  await expect.poll(() => running(page)).toBe(id)
  return page
}

async function waitForBWaiting(page: Page, a: string) {
  await expect.poll(() => workerState(page)).toEqual({ controller: 'activated', waiting: 'installed', registrations: 1, needRefresh: true })
  expect(await running(page)).toBe(a)
}

async function linkFormat(page: Page, entry: LibraryEntry) {
  await openBook(page, entry)
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  await pickFile(page, 'bookOptions.addEbook', pdf('update.pdf', pdfFixture('linearized.pdf')))
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })
}

test('old A pages load cold PDF after B deploy while B waits; B activates after the last A client closes and keeps the copy', async ({ page: seed, context, deploy }) => {
  const [a, b] = deploy.ids
  await recordedApple(seed)
  const member = await signedIn(seed)
  const titlePdf = 'Update PDF'
  const pdfEntry = await shelveReading(member, titlePdf, 3)

  // Seed page is Build A; one live A page with an open PDF reader, and one cold A page.
  const pageA = await openUnderA(seed, a)
  const cold = await openUnderA(seed, a)
  await seed.close()

  // Link the PDF under A (warms the shared + pdf groups), then read to page 2 so the reader is open.
  await linkFormat(pageA, pdfEntry)
  const manifestA = builtComicManifest(new URL('../.output-e2e-update-a/public/sw.js', import.meta.url))
  const before = await comicCacheState(pageA)
  expect(Object.keys(before).sort()).toEqual(['shared', 'pdf'].map((group) => must(manifestA.groups[group]).cacheName).sort())
  await openBook(pageA, pdfEntry)
  await openComic(pageA, 3)
  await showControls(pageA)
  await pageA.getByTestId('comic.next').click()
  await expect(pageA.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  const place = placeKey(member.id, pdfEntry.id)
  await expect.poll(async () => (await localPlace(pageA, place))?.page ?? null).toBe(1)
  // Open the controls sheet again so the A reader is visibly active while B waits.
  await expect(pageA.getByTestId('comic.controlsPanel')).toBeVisible()

  // Make every comic group cold for the cold A page (the shell and device copy stay).
  for (const page of [pageA, cold]) await clearComicCaches(page)
  expect(await comicCacheState(pageA)).toEqual({})

  // Deploy B on the same origin. B waits: A still controls the active reader page and the cold A page.
  const incoming = context.waitForEvent('serviceworker')
  await deploy.updateFrom(pageA)
  await waitForBWaiting(pageA, a)
  await waitForBWaiting(cold, a)
  await expect(pageA.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  await expect(pageA.getByTestId('comic.controlsPanel')).toBeVisible()

  // The cold A page (its document still A, caches empty) opens the cold PDF group from the network/carry far side of deploy.
  const coldRequests: string[] = []
  cold.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/')) coldRequests.push(path)
  })
  await openBook(cold, pdfEntry)
  await expect(cold.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
  await cold.getByTestId('book.read').click()
  await expect(cold.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(cold.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  await closeComic(cold)
  expect(coldRequests.some((path) => path.includes('/_nuxt/comic-pdf') || path.startsWith('/pdfjs/'))).toBe(true)
  expect(coldRequests.some((path) => path.includes('/_nuxt/comic-cbz') || path.includes('/_nuxt/comic-images'))).toBe(false)

  // Close the cold page; the active reader still keeps B waiting.
  await cold.close()
  await waitForBWaiting(pageA, a)
  // The active reader is still usable under A while B waits.
  await pageA.getByTestId('comic.next').click()
  await expect(pageA.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')
  await pageA.getByTestId('comic.previous').click()
  await expect(pageA.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  await closeComic(pageA)

  // The last A client closes: B activates naturally; the linked copy and exact place survive.
  await pageA.close()
  const workerB = await incoming
  await expect.poll(() => workerB.evaluate(() => {
    const { waiting, active } = (self as unknown as ServiceWorkerGlobalScope).registration
    return { waiting: waiting?.state ?? null, active: active?.state }
  })).toEqual({ waiting: null, active: 'activated' })

  const fresh = await context.newPage()
  expect((await fresh.goto('/'))?.fromServiceWorker()).toBe(true)
  await expect.poll(() => running(fresh)).toBe(b)
  const manifestB = builtComicManifest(new URL('../.output-e2e/public/sw.js', import.meta.url))
  const after = await comicCacheState(fresh)
  for (const name of Object.keys(after)) expect(Object.values(manifestB.groups).some((group) => group.cacheName === name)).toBe(true)
  // Old A comic caches are pruned by B's activate cleanup.
  for (const group of Object.values(manifestA.groups)) {
    if (group.cacheName !== must(manifestB.groups[group.id]).cacheName) expect(after).not.toHaveProperty(group.cacheName)
  }

  await openBook(fresh, pdfEntry)
  await expect(fresh.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
  await expect(fresh.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 20_000 })
  await fresh.getByTestId('book.read').click()
  await expect(fresh.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(fresh.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  await closeComic(fresh)
  expect((await comicRecords(fresh)).filter((record) => record.state === 'linked')).toHaveLength(1)
  expect((await localFiles(fresh)).some((path) => path.includes('/comics/objects/'))).toBe(true)
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
