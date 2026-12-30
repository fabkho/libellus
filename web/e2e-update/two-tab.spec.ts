import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rename, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { isoDay } from '../app/utils/dates'
import { appEnv } from '../e2e/appEnv'
import { test as flows } from '../e2e/fixtures'
import { openReader, shelve, withEbook } from '../e2e/readerSupport'
import { goto, openSettings, signedIn } from '../e2e/support'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { sql } from '../tests/support/stack'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

const output = (name: string) => fileURLToPath(new URL(`../${name}/public`, import.meta.url))
const buildA = process.env.LIBELLUS_UPDATE_BUILD_A ? resolve(process.env.LIBELLUS_UPDATE_BUILD_A) : output('.output-e2e-update-a')
const buildB = output('.output-e2e')
const buildId = async (root: string): Promise<string> => JSON.parse(await readFile(join(root, '_nuxt/builds/latest.json'), 'utf8')).id

type ServiceWorkerState = { waiting: string | null; controller: string | null; registrations: number; needRefresh: boolean }
type NuxtWindow = Window & { __NUXT__?: { config?: { app?: { buildId?: string } } } }
const running = (page: Page) => page.evaluate(() => (window as NuxtWindow).__NUXT__?.config?.app?.buildId)
const counts = (page: Page) => page.evaluate(() => ({
  loads: Number(sessionStorage.getItem('gate.loads')),
  changes: Number(sessionStorage.getItem('gate.controllerChanges')),
}))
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

// Deploy whole Nuxt builds atomically on the same origin. The app registers the
// real locked client; the test does not register, claim, or tell a worker to skip waiting.
const test = flows.extend<{ deploy: { ids: [string, string]; updateFrom: (page: Page) => Promise<void> } }>({
  deploy: async ({ baseURL, context }, use) => {
    const ids = await Promise.all([buildId(buildA), buildId(buildB)])
    expect(ids[0]).not.toBe(ids[1])
    const dir = await mkdtemp(join(tmpdir(), 'libellus-pwa-update-'))
    const live = join(dir, 'live')
    const port = new URL(defined(baseURL)).port
    let server: ReturnType<typeof spawn> | undefined
    try {
      await symlink(buildA, live, 'dir')
      const child = spawn(process.execPath, [fileURLToPath(new URL('../e2e/serve.mjs', import.meta.url)), port], {
        env: { ...appEnv(), LIBELLUS_SERVE_ROOT: live, LIBELLUS_SERVE_HOST: '127.0.0.1' },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      server = child
      await new Promise<void>((ready, reject) => {
        child.once('error', reject)
        child.once('exit', (code) => reject(new Error(`Update fixture exited (${code})`)))
        defined(child.stdout).once('data', () => ready())
      })
      await context.addInitScript(() => {
        if (window !== window.top || location.protocol !== 'http:') return
        const bump = (key: string) => sessionStorage.setItem(key, String(Number(sessionStorage.getItem(key)) + 1))
        bump('gate.loads')
        navigator.serviceWorker.addEventListener('controllerchange', () => bump('gate.controllerChanges'))
      })
      await use({ ids, async updateFrom(page) {
        const next = join(dir, 'next')
        await symlink(buildB, next, 'dir')
        await rename(next, live)
        // Force discovery now instead of waiting for the browser's periodic check. Do not activate.
        await page.evaluate(async () => defined(await navigator.serviceWorker.getRegistration()).update().then(() => undefined))
      } })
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

test.use({ chunksMayBeMissing: true }) // The explicit missing lazy route must really answer 404.

async function openUnderA(seed: Page, id: string) {
  await expect.poll(() => workerState(seed)).toMatchObject({ controller: 'activated', waiting: null, registrations: 1 })
  const page = await seed.context().newPage()
  expect((await page.goto('/'))?.fromServiceWorker()).toBe(true)
  await expect.poll(() => running(page)).toBe(id)
  return page
}

async function waitForB(page: Page, a: string, loads = 1) {
  // Wait for the locked client's waiting hint as well as native state. The old
  // client attached its implicit reload listener when it raised this hint.
  await expect.poll(() => workerState(page)).toEqual({ controller: 'activated', waiting: 'installed', registrations: 1, needRefresh: true })
  expect(await running(page)).toBe(a)
  expect(await counts(page)).toEqual({ loads, changes: 0 })
}

async function failLazyRoute(page: Page, name: string) {
  const url = `/_nuxt/nonexistent-${name}.js`
  const response = page.waitForResponse((response) => new URL(response.url()).pathname === url)
  await page.evaluate(async ({ url, name }) => {
    const root = document.getElementById('__nuxt') as HTMLElement & { __vue_app__: { config: { globalProperties: { $router: {
      addRoute(route: { path: string; component: () => Promise<unknown> }): void; push(path: string): Promise<unknown>
    } } } } }
    const router = root.__vue_app__.config.globalProperties.$router
    const path = `/__stale-${name}`
    router.addRoute({ path, component: () => import(url).catch((error: unknown) => {
      // Same signal as Vite's lazy loader, followed by a real Vue Router rejection.
      window.dispatchEvent(Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: error }))
      throw error
    }) })
    await router.push(path).catch(() => { /* no-op */ })
  }, { url, name })
  expect((await response).status()).toBe(404)
}

for (const focus of ['in field', 'off field'] as const) {
  test(`applying B reloads only the updater; peer keeps a Progress draft (${focus})`, async ({ page: seed, context, deploy }) => {
    const [a, b] = deploy.ids
    const member = await signedIn(seed)
    const entry = await shelve(member, 'Update gate', 'reading')
    const updater = await openUnderA(seed, a)
    const peer = await openUnderA(seed, a)
    await seed.close()
    await openSettings(updater)
    await updater.getByTestId('profile.update').click()
    await expect(updater.getByTestId('profile.updateResult')).toHaveText(en.profile.account.updateCurrent)
    expect(await counts(updater)).toEqual({ loads: 1, changes: 0 })

    await expect(peer.getByTestId('home.entryTitle')).toHaveText(entry.book.title)
    await peer.getByTestId('home.update').click()
    const wheel = peer.getByTestId('progress.wheel')
    const field = peer.getByTestId('progress.wheelInput')
    await wheel.click()
    await field.fill('64')
    await expect(field).toBeFocused()
    if (focus === 'off field') {
      await field.press('Enter')
      await expect(field).not.toBeFocused()
      await expect(wheel).toHaveAttribute('aria-valuenow', '64')
    }

    await deploy.updateFrom(updater)
    await waitForB(updater, a)
    await waitForB(peer, a)
    await Promise.all([updater.waitForEvent('load'), updater.getByTestId('profile.update').click()])
    expect(await running(updater)).toBe(b)
    expect(await counts(updater)).toEqual({ loads: 2, changes: 1 })
    await expect.poll(() => counts(peer)).toEqual({ loads: 1, changes: 1 })
    await expect.poll(() => workerState(peer)).toMatchObject({ waiting: null, controller: 'activated', registrations: 1, needRefresh: false })
    expect(await running(peer)).toBe(a)
    await expect(peer.getByTestId('progress')).toBeVisible()

    if (focus === 'in field') {
      await expect(field).toHaveValue('64')
      await field.press('Enter')
    } else {
      // A stale-route failure after takeover cannot override an open sheet, even off the text field.
      await failLazyRoute(peer, 'busy')
      await expect(peer.getByTestId('progress')).toBeVisible()
      expect(await counts(peer)).toEqual({ loads: 1, changes: 1 })
      await context.setOffline(true)
    }
    await expect(wheel).toHaveAttribute('aria-valuenow', '64')
    await peer.getByTestId('progress.action').click()
    await expect(peer.getByTestId('home.progressValue')).toHaveText('64')
    expect(await counts(peer)).toEqual({ loads: 1, changes: 1 })

    const progress = async () => (await sql<{ progress_page: number | null }>(
      'select progress_page from public.reading_sessions where entry_id = $1', [entry.id],
    ))[0]?.progress_page
    if (focus === 'off field') {
      const receiptCount = async () => defined((await sql<{ count: number }>(
        "select count(*)::int from public.synced_writes where member_id = $1 and action = 'update_progress'", [member.id],
      ))[0]).count
      await expect(peer.getByTestId('shell.syncLabel')).toHaveText(en.sync.chip.replace('{count}', '1'))
      expect(await progress()).toBeNull()
      expect(await receiptCount()).toBe(0)
      expect((await peer.reload())?.fromServiceWorker()).toBe(true)
      await expect.poll(() => running(peer)).toBe(b)
      await expect(peer.getByTestId('home.progressValue')).toHaveText('64')
      await expect(peer.getByTestId('shell.syncLabel')).toHaveText(en.sync.chip.replace('{count}', '1'))
      await context.setOffline(false)
      await expect(peer.getByTestId('shell.sync')).toBeHidden()
      await expect.poll(progress).toBe(64)
      expect(await receiptCount()).toBe(1)
    } else {
      await expect.poll(progress).toBe(64)
      // Same old document and new controller, now idle: only its own stale import can recover it.
      await Promise.all([peer.waitForEvent('load'), failLazyRoute(peer, 'idle')])
      expect(await running(peer)).toBe(b)
      expect(await counts(peer)).toEqual({ loads: 2, changes: 1 })
      // A lazy 404 on the current build has no update to apply.
      await failLazyRoute(peer, 'current')
      expect(await running(peer)).toBe(b)
      expect(await counts(peer)).toEqual({ loads: 2, changes: 1 })
    }
    expect(await counts(updater)).toEqual({ loads: 2, changes: 1 })
  })
}

test('B waits with an open reader and takes over naturally after the last A client closes', async ({ page: seed, context, deploy }) => {
  const [a, b] = deploy.ids
  const member = await signedIn(seed)
  const entry = await shelve(member, 'Metamorphosis', 'reading')
  const page = await openUnderA(seed, a)
  await seed.close()
  await withEbook(page, entry)
  await openReader(page)
  expect(await counts(page)).toEqual({ loads: 2, changes: 0 })
  const incoming = context.waitForEvent('serviceworker')
  await deploy.updateFrom(page)
  await waitForB(page, a, 2)
  await expect(page.getByTestId('reader')).toBeVisible()
  const workerB = await incoming
  await page.close()
  await expect.poll(() => workerB.evaluate(() => {
    const { waiting, active } = (self as unknown as ServiceWorkerGlobalScope).registration
    return { waiting: waiting?.state ?? null, active: active?.state }
  })).toEqual({ waiting: null, active: 'activated' })
  const reopened = await context.newPage()
  expect((await reopened.goto('/'))?.fromServiceWorker()).toBe(true)
  await expect.poll(() => running(reopened)).toBe(b)
  expect(await counts(reopened)).toEqual({ loads: 1, changes: 0 })
})

for (const state of ['reader', 'edit'] as const) {
  test(`an explicit update in another tab leaves the ${state} open`, async ({ page: seed, deploy }) => {
    const [a, b] = deploy.ids
    const member = await signedIn(seed)
    const entry = await shelve(member, 'Metamorphosis', 'reading')
    if (state === 'edit') {
      const finished = await createLibrary(member.client).finish(entry.id, { endedOn: isoDay() })
      expect(finished.error).toBeNull()
    }
    const updater = await openUnderA(seed, a)
    const peer = await openUnderA(seed, a)
    await seed.close()
    await openSettings(updater)
    if (state === 'reader') await withEbook(peer, entry)
    else await goto(peer, `/book/${entry.book.id}`)
    const surface = peer.getByTestId(state === 'reader' ? 'reader' : 'editSession')
    const draft = peer.getByTestId('editSession.pageCount')
    if (state === 'reader') {
      await openReader(peer)
    } else {
      await peer.getByTestId('history.edit').click()
      await draft.fill('132')
      await peer.getByTestId('editSession').getByRole('heading').click()
      await expect(draft).not.toBeFocused()
    }
    await expect(surface).toBeVisible()
    await deploy.updateFrom(updater)
    await waitForB(updater, a)
    await waitForB(peer, a, 2)
    await Promise.all([updater.waitForEvent('load'), updater.getByTestId('profile.update').click()])
    expect(await running(updater)).toBe(b)
    await expect.poll(() => counts(peer)).toEqual({ loads: 2, changes: 1 })
    await failLazyRoute(peer, state)
    await expect(surface).toBeVisible()
    if (state === 'edit') await expect(draft).toHaveValue('132')
    expect(await running(peer)).toBe(a)
    expect(await counts(peer)).toEqual({ loads: 2, changes: 1 })
    expect(await counts(updater)).toEqual({ loads: 2, changes: 1 })
  })
}
