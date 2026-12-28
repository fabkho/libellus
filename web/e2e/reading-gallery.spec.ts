import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { expect, test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { signedIn, signedInAsOwner } from './support'

test('the owner can update and undo the selected read, then switch to Depth and wrap around', async ({ page }) => {
  test.slow()
  await recordedShelf(page)
  const { client } = await signedInAsOwner(page)
  const library = createLibrary(client)
  const ids: string[] = []
  try {
    for (const [i, title] of ['Orchard', 'Moonrise', 'Paper Moon and the Sea of Stars'].entries()) {
      const entry = (await library.addToLibrary(catalogueEdition(title), { status: 'reading', startedOn: addDays(isoDay(), -i) })).data!
      ids.push(entry.id)
      expect((await library.updateProgress(entry.id, { page: 30 * (i + 1) })).error).toBeNull()
    }
    await page.reload()
    const gallery = page.getByTestId('home.readingGallery')
    const card = gallery.locator('article:not([inert])')
    await expect(gallery).toHaveAttribute('data-layout', 'accordion')
    await expect(card.getByTestId('home.entryTitle')).toContainText('Orchard')
    await gallery.getByTestId('home.readingNeighbour').last().click()
    await expect(card.getByTestId('home.entryTitle')).toContainText('Paper Moon')
    await card.getByTestId('home.update').click()
    await expect(page.getByTestId('progress.wheel')).toHaveAttribute('aria-valuenow', '90')
    await page.getByTestId('progress.plus').click()
    await page.getByTestId('progress.action').click()
    await expect(card.getByTestId('home.progressValue')).toHaveText('91')
    await card.getByTestId('home.undo').click()
    await expect(card.getByTestId('home.progressValue')).toHaveText('90')

    await page.goto('/profile/settings')
    await page.getByTestId('profile.customization').click()
    await expect(page.getByTestId('customization.readingLayout.accordion')).toHaveAttribute('aria-checked', 'true')
    const preview = page.getByTestId('customization.preview')
    await expect(preview).toBeVisible()
    await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    await expect(preview.getByTestId('customization.previewLabel')).toContainText(en.customization.preview)
    await expect(preview.getByTestId('customization.previewLabel')).toContainText(en.customization.readingLayoutOption.accordion)
    await page.getByTestId('customization.readingLayout.depth').click()
    await expect(page.getByTestId('customization.readingLayout.depth')).toHaveAttribute('aria-checked', 'true')
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'depth')
    await expect(preview.getByTestId('customization.previewLabel')).toContainText(en.customization.readingLayoutOption.depth)
    await page.goto('/')
    await expect(gallery).toHaveAttribute('data-layout', 'depth')
    await gallery.getByTestId('home.readingPick').first().press('ArrowLeft')
    await expect(card.getByTestId('home.entryTitle')).toContainText('Paper Moon')
    await card.getByTestId('home.entry').click()
    await expect(page.getByTestId('book.updateProgress')).toBeVisible()
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test('another member on a device set to Depth gets the Depth gallery and can switch or Reset via Customization', async ({ page }) => {
  const { client } = await signedIn(page)
  const library = createLibrary(client)
  for (const title of ['Orchard', 'Moonrise']) {
    const added = await library.addToLibrary(catalogueEdition(title), { status: 'reading', startedOn: isoDay() })
    expect(added.error).toBeNull()
  }
  await page.evaluate(() => localStorage.setItem('libellus-reading-layout', 'depth'))
  await page.reload()
  const gallery = page.getByTestId('home.readingGallery')
  await expect(gallery).toHaveAttribute('data-layout', 'depth')
  await page.goto('/profile/settings')
  await page.getByTestId('profile.customization').click()
  const preview = page.getByTestId('customization.preview')
  await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'depth')
  await expect(preview.getByTestId('customization.previewLabel')).toContainText(en.customization.readingLayoutOption.depth)
  await expect(page.getByTestId('customization.readingLayout.depth')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('customization.readingLayout.accordion').click()
  await expect(page.getByTestId('customization.readingLayout.accordion')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('customization.readingLayout.depth')).toHaveAttribute('aria-checked', 'false')
  await expect(page).toHaveURL(/\/profile\/customization\/?$/)
  await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'accordion')
  await expect(preview.getByTestId('customization.previewLabel')).toContainText(en.customization.readingLayoutOption.accordion)
  await page.goto('/')
  await expect(gallery).toHaveAttribute('data-layout', 'accordion')
  await page.goto('/profile/customization')
  await page.getByTestId('customization.reset').click()
  await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
  await expect(preview.getByTestId('customization.readingCard')).toHaveCount(2)
  await expect(preview.getByTestId('customization.previewLabel')).toContainText(en.customization.list)
  await page.goto('/')
  await expect(page.getByTestId('home.readingGallery')).toHaveCount(0)
  await expect(page.getByTestId('home.update')).toHaveCount(2)
})
