import { expect, type Locator, type Page } from '@playwright/test'
import de from '../i18n/locales/de.json' with { type: 'json' }
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { createLibrary } from '../app/data/library'
import { catalogueEdition, joinRead, shelve, startRead } from '../tests/support/buddy'
import { signUpMember, type TestMember } from '../tests/support/member'
import { test } from './fixtures'
import { friendOf } from './buddySuggestions'
import { expectAccessible, expectNoSideScroll, goto, signedIn, untilStill } from './support'

/**
 * UiCheckbox (Vue Bits SpringCheck, @fabkho/ui 0.19.1) in the screens that use it:
 * the destructive option in the buddy read's Leave confirm (`MembersSheet`), the
 * invite checklist (`UiCheckList` through `Picker`, SetupSheet), and the
 * Collections picker's own role="checkbox" rows, which stay the app's own.
 */

const optionRow = (checkbox: Locator) => checkbox.locator('xpath=ancestor::label[1]')

const wordStyle = (checkbox: Locator) =>
  optionRow(checkbox)
    .locator('.word')
    .evaluate((el) => {
      const style = getComputedStyle(el)
      return { textDecoration: style.textDecorationLine, opacity: style.opacity, color: style.color }
    })

const boxOutline = (checkbox: Locator) =>
  optionRow(checkbox)
    .locator('.box')
    .evaluate((el) => {
      const style = getComputedStyle(el)
      return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
    })

const checkVisual = (checkbox: Locator) =>
  optionRow(checkbox).evaluate((row) => {
    const fill = row.querySelector<HTMLElement>('.fill')
    const box = row.querySelector<HTMLElement>('.box')
    const tick = row.querySelector<SVGPathElement>('.tick path')
    const word = row.querySelector<HTMLElement>('.word')
    const input = row.querySelector<HTMLInputElement>('input[type=checkbox]')
    const transformOf = (el: HTMLElement | null) => (el ? getComputedStyle(el).transform : '')
    return {
      checked: Boolean(input?.checked),
      fillInline: fill?.style.transform ?? '',
      fillComputed: transformOf(fill),
      boxComputed: transformOf(box),
      tickDashInline: tick?.style.strokeDashoffset ?? '',
      tickDashComputed: tick ? Number.parseFloat(getComputedStyle(tick).strokeDashoffset) : Number.NaN,
      wordOpacity: word ? Number.parseFloat(getComputedStyle(word).opacity) : Number.NaN,
    }
  })

async function expectCheckedVisual(checkbox: Locator) {
  await expect(checkbox).toBeChecked()
  await expect
    .poll(async () => {
      const visual = await checkVisual(checkbox)
      return {
        checked: visual.checked,
        fillInline: visual.fillInline,
        fillFull: visual.fillComputed.startsWith('matrix(1, 0, 0, 1'),
        boxFull: visual.boxComputed.startsWith('matrix(1, 0, 0, 1'),
        tickInline: visual.tickDashInline,
        tickLanded: Math.abs(visual.tickDashComputed) < 0.01,
        wordsVisible: visual.wordOpacity === 1,
      }
    })
    .toEqual({
      checked: true,
      fillInline: 'scale(1)',
      fillFull: true,
      boxFull: true,
      tickInline: '0',
      tickLanded: true,
      wordsVisible: true,
    })
}
async function openLeaveConfirm(page: Page, readId: string) {
  await goto(page, `/together/${readId}`)
  await expect(page.getByTestId('together')).toBeVisible()
  await page.getByTestId('together.more').click()
  await expect(page.getByTestId('together.menu')).toBeVisible()
  await untilStill(page)
  await page.getByTestId('together.menu.members').click()
  await expect(page.getByTestId('buddyMembers')).toBeVisible()
  await untilStill(page)
  await page.getByTestId('buddyMembers.leave').click()
  await expect(page.getByTestId('buddyLeave')).toBeVisible()
  await untilStill(page)
  return page.getByTestId('buddyLeave.deleteMine')
}

async function openInviteStep(page: Page, viewer: TestMember, friends: TestMember[]) {
  if (!friends.length) throw new Error('expected at least one friend')
  const entry = await shelve(viewer, 'Checklist Book')
  await goto(page, `/book/${entry.book.id}`)
  await expect(page.getByTestId('book.together.start')).toBeVisible()
  await page.getByTestId('book.together.start').click()
  await expect(page.getByTestId('buddySetup')).toBeVisible()
  await untilStill(page)
  await page.getByTestId('buddySetup.next').click()
  await page.getByTestId('buddySetup.next').click()
  await expect(page.getByTestId('buddySetup.picker.list')).toBeVisible()
  await expect(page.getByTestId('buddySetup.picker.list').getByRole('checkbox')).toHaveCount(friends.length)
  return page.getByTestId('buddySetup.picker.list')
}

async function openInviteSheet(page: Page, viewer: TestMember, friends: TestMember[]) {
  if (!friends.length) throw new Error('expected at least one friend')
  const made = await startRead(viewer, { title: 'Invite Sheet Book', parts: 2 })
  await goto(page, `/together/${made.id}`)
  await expect(page.getByTestId('together')).toBeVisible()
  await page.getByTestId('together.more').click()
  await expect(page.getByTestId('together.menu')).toBeVisible()
  await untilStill(page)
  await page.getByTestId('together.menu.invite').click()
  await expect(page.getByTestId('buddyInvite')).toBeVisible()
  await expect(page.getByTestId('buddyInvite.picker.list')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('buddyInvite.picker.list').getByRole('checkbox')).toHaveCount(friends.length)
  return page.getByTestId('buddyInvite.picker.list')
}

test.describe('UiCheckbox / SpringCheck in Libellus', () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

  test('buddy read leave: the destructive option ticks, untick, keyboard, focus and no strike', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const friend = await signUpMember()
    const made = await startRead(viewer, { title: 'Spring Check Leave', parts: 3 })
    if (!made.linkToken) throw new Error('Fixture failed: no link token')
    await joinRead(friend, made.linkToken)

    const checkbox = await openLeaveConfirm(page, made.id)
    const row = optionRow(checkbox)
    await expect(checkbox).not.toBeChecked()
    await expect(row).toContainText(en.together.members.deleteMine)

    // The destructive option opts out of SpringCheck's strike rule; its label is never crossed out.
    await expect(row.locator('.rule')).toHaveCount(0)
    expect((await wordStyle(checkbox)).textDecoration).toBe('none')

    // Controlled v-model: a touch tap on the label text ticks it, the native input follows, and the fill swells.
    await row.locator('.words').tap()
    await expect(checkbox).toBeChecked()
    await expect.poll(() => row.locator('.fill').evaluate((el) => (el as HTMLElement).style.transform)).toBe('scale(1)')
    await checkbox.uncheck()
    await expect(checkbox).not.toBeChecked()

    // Keyboard focus shows the ring; Space and Enter both toggle the native checkbox.
    await page.keyboard.press('Tab')
    await checkbox.focus()
    await expect(checkbox).toBeFocused()
    const outline = await boxOutline(checkbox)
    expect(outline.style).not.toBe('none')
    expect(outline.width).toBeGreaterThanOrEqual(2)
    await page.keyboard.press('Space')
    await expect(checkbox).toBeChecked()
    await page.keyboard.press('Space')
    await expect(checkbox).not.toBeChecked()
    await page.keyboard.press('Enter')
    await expect(checkbox).toBeChecked()
    await page.keyboard.press('Enter')
    await expect(checkbox).not.toBeChecked()

    // Reduce Motion (the suite's default): the fill jumps to its target and the pointer adds no press scale.
    await row.dispatchEvent('pointerdown', { button: 0, pointerId: 1 })
    await expect(row).not.toHaveAttribute('data-pressed', 'true')
    await row.dispatchEvent('pointerup', { pointerId: 1 })

    // App-controlled reset: closing and reopening the question starts with the option unticked again.
    await row.locator('.words').click()
    await expect(checkbox).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('buddyLeave')).toBeHidden()
    await untilStill(page)
    await page.getByTestId('buddyMembers.leave').click()
    await expect(page.getByTestId('buddyLeave')).toBeVisible()
    await untilStill(page)
    await expect(page.getByTestId('buddyLeave.deleteMine')).not.toBeChecked()

    // 390 and 320 px, dark and light: the row stays in the card, wraps, and the box stays reachable.
    const checkboxNow = page.getByTestId('buddyLeave.deleteMine')
    await checkboxNow.check()
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      for (const scheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await untilStill(page)
        await expectNoSideScroll(page, `the Leave confirm checkbox at ${width}px (${scheme})`)
        const labelBox = await optionRow(checkboxNow).boundingBox()
        const box = await optionRow(checkboxNow).locator('.box-wrap').boundingBox()
        expect(labelBox?.width ?? 0).toBeGreaterThan(0)
        expect(labelBox?.height ?? 0).toBeGreaterThanOrEqual(44)
        expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
        const word = await wordStyle(checkboxNow)
        expect(word.textDecoration).toBe('none')
        expect(Number(word.opacity), 'checked copy keeps full opacity').toBe(1)
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expectAccessible(page, 'the Leave confirm with the UiCheckbox')
  })

  test('buddy read leave in German at 320 px: the long label wraps and keeps the whole row usable', async ({ page }) => {
    test.slow()
    await page.setViewportSize({ width: 320, height: 700 })
    await page.addInitScript(() => localStorage.setItem('libellus-locale', 'de'))
    const viewer = await signedIn(page)
    const made = await startRead(viewer, { title: 'Spring Check Deutsch', parts: 2 })
    const checkbox = await openLeaveConfirm(page, made.id)
    const row = optionRow(checkbox)
    await expect(row).toContainText(de.together.members.deleteMine)
    await expect(row.locator('.rule')).toHaveCount(0)
    await checkbox.check()
    await expect(checkbox).toBeChecked()
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await untilStill(page)
      await expectNoSideScroll(page, `the German Leave confirm checkbox at 320px (${scheme})`)
      const labelBox = await row.boundingBox()
      const box = await row.locator('.box-wrap').boundingBox()
      expect(labelBox?.height ?? 0, 'the long label wraps instead of clipping').toBeGreaterThan(44)
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320)
      expect((await wordStyle(checkbox)).textDecoration).toBe('none')
    }
    // The long label has no strike rule drawn across its wrapped lines.
    await expect(row.locator('.rule')).toHaveCount(0)
  })

  test.describe('motion', () => {
    test.use({ reducedMotion: 'no-preference' })

    test('with Reduce Motion off, the press scales the box and the spring settles', async ({ page }) => {
      const viewer = await signedIn(page)
      const made = await startRead(viewer, { title: 'Spring Check Motion', parts: 2 })
      const checkbox = await openLeaveConfirm(page, made.id)
      const row = optionRow(checkbox)
      await row.dispatchEvent('pointerdown', { button: 0, pointerId: 1 })
      await expect(row).toHaveAttribute('data-pressed', 'true')
      await expect
        .poll(() => row.locator('.box-wrap').evaluate((el) => getComputedStyle(el).transform))
        .toMatch(/^matrix\(0\.95/)
      await row.dispatchEvent('pointerup', { pointerId: 1 })
      await expect(row).not.toHaveAttribute('data-pressed', 'true')
      await row.locator('.words').click()
      await expect(checkbox).toBeChecked()
      await expect.poll(() => row.locator('.fill').evaluate((el) => (el as HTMLElement).style.transform)).toBe('scale(1)')
    })
  })

  test('buddy-read invite checklist: filter, tick, keyboard, max and disabled rows', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const friends: TestMember[] = []
    friends.push(await friendOf(viewer, 'Maximiliane von Hohenberg-Zuppingen'))
    for (let n = 2; n <= 12; n++) friends.push(await friendOf(viewer, `Friend ${String(n).padStart(2, '0')}`))
    const fieldset = await openInviteStep(page, viewer, friends)
    const options = fieldset.getByRole('checkbox')
    const count = page.getByTestId('buddySetup.picker.list.count')
    const status = (selected: number) => en.uiText.checkList.countMax.replace('{count}', String(selected)).replace('{max}', '11')

    // APG group named by the fieldset legend; all rows are native checkboxes with their test ids.
    await expect(page.getByRole('group', { name: en.together.setup.invite.label })).toBeVisible()
    await expect(options).toHaveCount(12)
    await expect(count).toHaveText(status(0))
    const first = page.getByTestId(`buddySetup.picker.list.option.${friends[0]?.id}`)
    await expect(first).toHaveAttribute('data-testid', `buddySetup.picker.list.option.${friends[0]?.id}`)
    await expect(optionRow(first).locator('.rule')).toHaveCount(0)

    // Filter: hides rows, keeps the count, says when nothing matches.
    const filter = page.getByTestId('buddySetup.picker.list.filter')
    await filter.fill('Maximiliane')
    await expect(options).toHaveCount(1)
    await expect(first).toBeVisible()
    await expect(count).toHaveText(status(0))
    await filter.fill('zzzz-nobody')
    await expect(options).toHaveCount(0)
    await expect(count).toContainText(en.uiText.checkList.none)
    await filter.fill('')
    await expect(options).toHaveCount(12)

    // Keyboard focus shows the ring; Space and Enter tick and untick the native checkbox.
    await page.keyboard.press('Tab')
    await first.focus()
    await expect(first).toBeFocused()
    const outline = await boxOutline(first)
    expect(outline.style).not.toBe('none')
    expect(outline.width).toBeGreaterThanOrEqual(2)
    await page.keyboard.press('Space')
    await expect(first).toBeChecked()
    await expect(count).toHaveText(status(1))
    await page.keyboard.press('Enter')
    await expect(first).not.toBeChecked()
    await expect(count).toHaveText(status(0))

    // Tick 11 of 12: the 12th is disabled (native disabled, dimmed), stays unticked and cannot be activated.
    for (let i = 0; i < 11; i++) await options.nth(i).check()
    await expect(count).toHaveText(status(11))
    const last = options.nth(11)
    await expect(last).toBeDisabled()
    await expect(optionRow(last)).toHaveAttribute('data-disabled', 'true')
    await expect(last).not.toBeChecked()
    await optionRow(last).locator('.words').click({ force: true })
    await expect(last).not.toBeChecked()
    await last.evaluate((el) => (el as HTMLElement).click())
    await expect(last).not.toBeChecked()
    await expect(count).toHaveText(status(11))
    const dim = await optionRow(last).evaluate((el) => {
      let effective = 1
      const chain: { tag: string; testid: string | null; opacity: number }[] = []
      for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
        const opacity = Number.parseFloat(getComputedStyle(node).opacity)
        effective *= Number.isFinite(opacity) ? opacity : 1
        chain.push({ tag: node.tagName.toLowerCase(), testid: node.getAttribute('data-testid'), opacity })
        if (node.tagName === 'FIELDSET') break
      }
      return { own: Number.parseFloat(getComputedStyle(el).opacity), effective, chain }
    })
    // Dimmed once: the checkbox row is 0.5 and no wrapper multiplies another 0.5 (~0.25).
    expect(dim.own).toBeCloseTo(0.5, 2)
    expect(dim.effective).toBeCloseTo(0.5, 2)
    expect(dim.chain.filter((node) => node.tag === 'label')).toHaveLength(1)
    expect(dim.chain.filter((node) => node.tag !== 'label').every((node) => node.opacity === 1)).toBe(true)

    // Untick one: it is available again and the previously disabled row can be ticked; the new unselected row is disabled.
    await options.nth(0).uncheck()
    await expect(count).toHaveText(status(10))
    await expect(last).toBeEnabled()
    await last.check()
    await expect(count).toHaveText(status(11))
    await expect(options.nth(0)).toBeDisabled()

    // Both themes and 320/390 px: the list and its long name wrap inside the sheet; nothing is struck through.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      for (const scheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await untilStill(page)
        await expectNoSideScroll(page, `the Invite step checklist at ${width}px (${scheme})`)
        const rowBox = await optionRow(first).boundingBox()
        expect(rowBox?.width ?? 0).toBeGreaterThan(0)
        expect((rowBox?.x ?? -0.5) + (rowBox?.width ?? 0)).toBeLessThanOrEqual(width)
        expect(await optionRow(first).locator('.rule').count()).toBe(0)
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expectAccessible(page, 'the Invite step with the UiCheckList')

    // The long name wraps rather than scrolling sideways at 320 px.
    await page.setViewportSize({ width: 320, height: 844 })
    await page.emulateMedia({ colorScheme: 'light' })
    await untilStill(page)
    const longRow = optionRow(first)
    const longBox = await longRow.boundingBox()
    expect(longBox?.height ?? 0).toBeGreaterThan(44)
    await expectNoSideScroll(page, 'the long German name in the Invite step at 320px')
  })

  test('buddy-read invite checklist in German at 320 px: labels and a long name fit', async ({ page }) => {
    test.slow()
    await page.setViewportSize({ width: 320, height: 700 })
    await page.addInitScript(() => localStorage.setItem('libellus-locale', 'de'))
    const viewer = await signedIn(page)
    const long = await friendOf(viewer, 'Maximiliane von Hohenberg-Zuppingen')
    const other = await friendOf(viewer, 'Jörg')
    const fieldset = await openInviteStep(page, viewer, [long, other])
    await expect(fieldset.getByRole('checkbox')).toHaveCount(2)
    await expect(page.getByTestId('buddySetup.picker.list.filter')).toHaveAttribute('placeholder', de.uiText.checkList.filter)
    const row = optionRow(page.getByTestId(`buddySetup.picker.list.option.${long.id}`))
    await expect(row).toContainText('Maximiliane von Hohenberg-Zuppingen')
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await untilStill(page)
      await expectNoSideScroll(page, `the German Invite step checklist at 320px (${scheme})`)
      const box = await row.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThan(44)
      expect((box?.x ?? -0.5) + (box?.width ?? 0)).toBeLessThanOrEqual(320)
    }
  })

  test('buddy-read checklist: tapping the row label text (not the input overlay) ticks and updates the count', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const setupFriends = [await friendOf(viewer, 'Label Tap One'), await friendOf(viewer, 'Label Tap Two')]
    const fieldset = await openInviteStep(page, viewer, setupFriends)
    const count = page.getByTestId('buddySetup.picker.list.count')
    const status = (selected: number) => en.uiText.checkList.countMax.replace('{count}', String(selected)).replace('{max}', '11')
    const first = page.getByTestId(`buddySetup.picker.list.option.${setupFriends[0]?.id}`)
    const row = optionRow(first)
    const label = row.getByText('Label Tap One', { exact: true })

    // The tap lands on the label text, right of the 28 px native input overlay.
    const labelBox = await label.boundingBox()
    const inputBox = await row.locator('.box-wrap').boundingBox()
    expect(labelBox?.x ?? 0).toBeGreaterThan((inputBox?.x ?? 0) + (inputBox?.width ?? 0))
    expect(labelBox?.width ?? 0).toBeGreaterThan(0)
    await label.tap()
    await expect(first).toBeChecked()
    await expect(count).toHaveText(status(1))
    await expectCheckedVisual(first)

    // Tapping the label text again unticks and ticks it in light as well as dark.
    await page.emulateMedia({ colorScheme: 'light' })
    await untilStill(page)
    await label.tap()
    await expect(first).not.toBeChecked()
    await expect(count).toHaveText(status(0))
    await label.tap()
    await expect(first).toBeChecked()
    await expect(count).toHaveText(status(1))
    await expectCheckedVisual(first)
    await label.tap()
    await expect(first).not.toBeChecked()
    await expect(count).toHaveText(status(0))
    await expect(fieldset.getByRole('checkbox')).toHaveCount(2)

  })

  test('buddy-read invite sheet checklist: tapping the row label text ticks and updates the count', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const sheetFriends = [await friendOf(viewer, 'Sheet Tap Friend')]
    const sheetList = await openInviteSheet(page, viewer, sheetFriends)
    const sheetOption = sheetList.getByRole('checkbox').first()
    const sheetRow = optionRow(sheetOption)
    const sheetLabel = sheetRow.getByText('Sheet Tap Friend', { exact: true })
    const sheetCount = page.getByTestId('buddyInvite.picker.list.count')
    const sheetStatus = (selected: number) =>
      en.uiText.checkList.countMax.replace('{count}', String(selected)).replace('{max}', '11')
    await expect(sheetCount).toHaveText(sheetStatus(0))
    const sheetInputBox = await sheetRow.locator('.box-wrap').boundingBox()
    const sheetLabelBox = await sheetLabel.boundingBox()
    expect(sheetLabelBox?.x ?? 0).toBeGreaterThan((sheetInputBox?.x ?? 0) + (sheetInputBox?.width ?? 0))
    await sheetLabel.tap()
    await expect(sheetOption).toBeChecked()
    await expect(sheetCount).toHaveText(sheetStatus(1))
    await expectCheckedVisual(sheetOption)
    await page.emulateMedia({ colorScheme: 'light' })
    await untilStill(page)
    await sheetLabel.tap()
    await expect(sheetOption).not.toBeChecked()
    await expect(sheetCount).toHaveText(sheetStatus(0))
    await sheetLabel.tap()
    await expect(sheetOption).toBeChecked()
    await expect(sheetCount).toHaveText(sheetStatus(1))
    await expectCheckedVisual(sheetOption)
    await sheetLabel.tap()
    await expect(sheetOption).not.toBeChecked()
    await expect(sheetCount).toHaveText(sheetStatus(0))
  })

  test('buddy-read invite checklist: ticked rows keep their checked visuals and count through filter re-renders in both themes', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const friends: TestMember[] = [await friendOf(viewer, 'Maximiliane von Hohenberg-Zuppingen')]
    for (const name of ['Friend A', 'Friend B', 'Friend C']) friends.push(await friendOf(viewer, name))
    const fieldset = await openInviteStep(page, viewer, friends)
    const options = fieldset.getByRole('checkbox')
    const filter = page.getByTestId('buddySetup.picker.list.filter')
    const count = page.getByTestId('buddySetup.picker.list.count')
    const status = (selected: number) => en.uiText.checkList.countMax.replace('{count}', String(selected)).replace('{max}', '11')
    const tickedA = page.getByTestId(`buddySetup.picker.list.option.${friends[1]?.id}`)
    const tickedB = page.getByTestId(`buddySetup.picker.list.option.${friends[2]?.id}`)

    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await untilStill(page)
      await expect(count).toHaveText(status(0))
      await optionRow(tickedA).getByText('Friend A', { exact: true }).tap()
      await optionRow(tickedB).getByText('Friend B', { exact: true }).tap()
      await expect(tickedA).toBeChecked()
      await expect(tickedB).toBeChecked()
      await expect(count).toHaveText(status(2))
      await expectCheckedVisual(tickedA)
      await expectCheckedVisual(tickedB)

      // Typing in the filter re-renders the list while the ticked rows stay mounted.
      await filter.fill('Friend')
      await expect(options).toHaveCount(3)
      await expect(count).toHaveText(status(2))
      await expectCheckedVisual(tickedA)
      await expectCheckedVisual(tickedB)

      // Clearing it re-renders again, all four rows back.
      await filter.fill('')
      await expect(options).toHaveCount(4)
      await expect(count).toHaveText(status(2))
      await expectCheckedVisual(tickedA)
      await expectCheckedVisual(tickedB)

      // A filter that hides the ticked rows and clears: the rows remount still ticked and filled.
      await filter.fill('Maximiliane')
      await expect(options).toHaveCount(1)
      await expect(count).toHaveText(status(2))
      await filter.fill('')
      await expect(options).toHaveCount(4)
      await expect(count).toHaveText(status(2))
      await expectCheckedVisual(tickedA)
      await expectCheckedVisual(tickedB)

      // A row that lived through the re-renders still toggles off by its label.
      await optionRow(tickedA).getByText('Friend A', { exact: true }).tap()
      await expect(tickedA).not.toBeChecked()
      await expect(count).toHaveText(status(1))
      await expectCheckedVisual(tickedB)
      await optionRow(tickedB).getByText('Friend B', { exact: true }).tap()
      await expect(tickedB).not.toBeChecked()
      await expect(count).toHaveText(status(0))
    }
  })

  test('the Collections picker keeps its own role=checkbox rows, not SpringCheck', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const library = createLibrary(viewer.client)
    const collections = createCollections(viewer.client)
    const added = await library.addToLibrary(catalogueEdition('Checkbox Picker'))
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    const names = ['Picker One', 'Picker Two']
    const made: string[] = []
    for (const name of names) {
      const collection = await collections.create(name)
      if (collection.error || !collection.data) throw new Error(`Fixture failed: ${String(collection.error)}`)
      made.push(collection.data.id)
    }
    const put = await collections.addEntry(made[0] ?? '', added.data.book)
    if (put.error) throw new Error(`Fixture failed: ${String(put.error)}`)

    await goto(page, `/book/${added.data.book.id}`)
    await expect(page.getByTestId('book.title')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('book.addToCollection').click()
    await expect(page.getByTestId('picker')).toBeVisible()
    await untilStill(page)

    const rows = page.getByTestId('picker.collection')
    await expect(rows).toHaveCount(2)
    await expect(page.getByTestId('picker').locator('.ui-check')).toHaveCount(0)
    await expect(page.getByTestId('picker').locator('input[type=checkbox]')).toHaveCount(0)
    for (const row of await rows.all()) {
      await expect(row).toHaveRole('checkbox')
      await expect(row).toHaveAttribute('aria-checked', /true|false/)
    }
    const first = rows.filter({ hasText: names[0] })
    const second = rows.filter({ hasText: names[1] })
    await expect(first).toHaveAttribute('aria-checked', 'true')
    await expect(second).toHaveAttribute('aria-checked', 'false')
    await second.click()
    await expect(second).toHaveAttribute('aria-checked', 'true')
    await first.click()
    await expect(first).toHaveAttribute('aria-checked', 'false')

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      for (const scheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await untilStill(page)
        await expectNoSideScroll(page, `the Collection picker at ${width}px (${scheme})`)
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expectAccessible(page, 'the Collection picker')
  })
})
