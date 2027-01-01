import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { createCollectionCovers, type CollectionCoverFile } from '../app/data/collectionCover'
import type { TestMember } from '../tests/support/member'
import { sql } from '../tests/support/stack'
import { test } from './fixtures'
import { keepShell } from './offlineShell'
import { goto, signedIn, untilStill } from './support'

/**
 * Collection covers offline (M5, docs/parity.md Collection): a cached cover still shows on a
 * reload without a connection, an uncached cover falls back to the mosaic (never clearing
 * cover_path, so it shows once online again), the cover sheet's actions are disabled offline,
 * and deleting the Collection clears its Storage folder with no broken image left behind.
 * Chromium with the loaded shell kept (`keepShell`), like offline-sync.spec.ts.
 */
test.use({
  browserName: 'chromium',
  viewport: { width: 390, height: 844 },
  colorScheme: 'dark',
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
})

const must = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

async function coverFile(colour: string): Promise<CollectionCoverFile> {
  const buffer = await sharp({ create: { width: 512, height: 768, channels: 3, background: colour } }).webp({ quality: 80 }).toBuffer()
  return { blob: new Blob([new Uint8Array(buffer)], { type: 'image/webp' }), type: 'image/webp', width: 512, height: 768 }
}

async function seedCover(member: TestMember, collectionId: string, colour: string) {
  const saved = await createCollectionCovers(member.client).save(collectionId, await coverFile(colour))
  if (saved.error || !saved.data) throw new Error(`Cover fixture failed: ${String(saved.error)}`)
  return saved.data.path
}

function row(page: Page, name: string) {
  return page.getByTestId('collections.item').filter({ has: page.getByTestId('collections.itemName').filter({ hasText: new RegExp(`^${name}$`) }) })
}

async function faceOf(page: Page, name: string) {
  return row(page, name).getByTestId('collections.itemCover')
}

async function expectCustom(page: Page, name: string) {
  const face = await faceOf(page, name)
  await expect(face).toHaveAttribute('data-cover', 'custom')
  await expect.poll(async () => face.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('offline a cached cover shows, an uncached one falls back to the mosaic, actions are disabled, and delete cleans up', async ({ page, baseURL }) => {
  test.setTimeout(180_000)
  const member = await signedIn(page)
  const collections = createCollections(member.client)
  const madeA = await collections.create('Cached cover')
  const madeB = await collections.create('Uncached cover')
  if (madeA.error || !madeA.data || madeB.error || !madeB.data) throw new Error('Collection fixture failed')
  const a = madeA.data
  const b = madeB.data
  try {
    await seedCover(member, a.id, '#b3392f')
    await seedCover(member, b.id, '#2f5fb3')

    const network = await keepShell(page, must(baseURL))
    let bRequests = 0
    let blockB = true
    await page.route('**/storage/v1/object/**', async (route) => {
      if (blockB && route.request().url().includes(`/${b.id}/`)) {
        bRequests += 1
        return route.abort('internetdisconnected')
      }
      await route.fallback()
    })

    await goto(page, '/collections')
    await expect(row(page, 'Cached cover')).toHaveCount(1)
    await expect(row(page, 'Uncached cover')).toHaveCount(1)
    await expectCustom(page, 'Cached cover')
    await expect.poll(() => bRequests).toBeGreaterThan(0)
    await expect(await faceOf(page, 'Uncached cover')).toHaveAttribute('data-cover', 'mosaic')
    await expect((await faceOf(page, 'Uncached cover')).locator('img')).toHaveCount(0)

    // Offline reload: the cached cover comes from IndexedDB, the uncached one stays the mosaic.
    await network.goOffline()
    await page.reload()
    await untilStill(page)
    await expect(page.getByTestId('collections.title')).toBeVisible()
    await expectCustom(page, 'Cached cover')
    await expect(await faceOf(page, 'Uncached cover')).toHaveAttribute('data-cover', 'mosaic')
    await expect((await faceOf(page, 'Uncached cover')).locator('img')).toHaveCount(0)

    // On the Collection page offline: cached header face, cover sheet preview and disabled actions.
    await row(page, 'Cached cover').click()
    await expect(page.getByTestId('collection.title')).toHaveText('Cached cover')
    await untilStill(page)
    const header = page.getByTestId('collection.cover')
    await expect(header).toHaveAttribute('data-cover', 'custom')
    await expect.poll(async () => header.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
    await page.getByTestId('collection.more').click()
    await expect(page.getByTestId('collectionOptions')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('collectionOptions.cover').click()
    await expect(page.getByTestId('coverSheet')).toBeVisible()
    await untilStill(page)
    await expect(page.getByTestId('coverSheet.preview')).toHaveAttribute('data-cover', 'custom')
    await expect(page.getByTestId('coverSheet.choose')).toHaveText(en.common.offline)
    await expect(page.getByTestId('coverSheet.choose')).toBeDisabled()
    await expect(page.getByTestId('coverSheet.remove')).toHaveText(en.common.offline)
    await expect(page.getByTestId('coverSheet.remove')).toBeDisabled()
    await expect(page.getByTestId('coverSheet.offline')).toHaveText(en.collectionCover.offline)
    await page.getByTestId('coverSheet.cancel').click()
    await expect(page.getByTestId('coverSheet')).toBeHidden()

    // Online again: cover_path was never cleared, so the uncached cover downloads and shows.
    blockB = false
    await network.goOnline()
    await goto(page, '/collections')
    await untilStill(page)
    await expectCustom(page, 'Uncached cover')

    // Delete the Collection with its cover in memory: folder cleared, row gone, nothing broken left.
    await goto(page, `/collections/${a.id}`)
    await expect(page.getByTestId('collection.cover')).toHaveAttribute('data-cover', 'custom')
    await page.getByTestId('collection.more').click()
    await expect(page.getByTestId('collectionOptions')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('collectionOptions.delete').click()
    await page.getByTestId('collectionOptions.confirmDelete').click()
    await expect(page.getByTestId('collectionOptions')).toBeHidden()
    await expect(page).toHaveURL(/\/collections\/?$/)
    await untilStill(page)
    await expect(row(page, 'Cached cover')).toHaveCount(0)
    await expect
      .poll(async () => {
        const objects = await sql<{ name: string }>(
          `select name from storage.objects where bucket_id = 'collection-covers' and name like $1`,
          [`${member.id}/${a.id}/%`],
        )
        return objects.length
      })
      .toBe(0)
    const broken = await page.evaluate(() =>
      [...document.images].filter((img) => img.src.startsWith('blob:') && (!img.complete || img.naturalWidth === 0)).map((img) => img.src),
    )
    expect(broken).toEqual([])
  } finally {
    await collections.delete(a.id).catch(() => undefined)
    await collections.delete(b.id).catch(() => undefined)
  }
})
