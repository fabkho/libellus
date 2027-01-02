/**
 * Real-device check of the system Back with something open (#62): Chrome on
 * the Android emulator, signed in by `smoke.ts` first (same `--out`, it reuses
 * her `member.json`). Not part of CI, and no Playwright flow covers it
 * any more: the system Back is checked here, on the device.
 *
 * Cold `/book/` opens the Book sheet over Home; an in-app `/book/` address swaps the Book in the same sheet; then Edit read and Back (the Edit read sheet closes, the Book sheet stays); Edit read and Close; the Delete question over Edit read and Back twice (the confirm, then Edit read), then Back closes the Book sheet to Home; Search from the reopened Book sheet and Back; the avatar on Home (it opens the Profile) and Back.
 * Then the avatar on Home (it opens the Profile) and Back. Each step prints where the page is and what is open; a few take a screenshot of the whole screen.
 *
 *   pnpm tsx e2e/android/back.ts --base http://localhost:3065 --out /tmp/libellus-android --real --gesture
 *
 * `--real` taps with a finger (adb input; otherwise the DevTools protocol),
 * `--gesture` goes back with a swipe in from the left edge (otherwise the Back
 * key), `--menu` runs only the avatar part.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Page } from '@playwright/test'
import sharp from 'sharp'

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://localhost:3062' },
    out: { type: 'string', default: '/tmp/libellus-android' },
    name: { type: 'string', default: 'back' },
    gesture: { type: 'boolean', default: false },
    real: { type: 'boolean', default: false },
    menu: { type: 'boolean', default: false },
  },
})
const OUT = need(args.out)
const ADB = process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, 'platform-tools', 'adb') : 'adb'
const adb = (...command: string[]) => execFileSync(ADB, command, { maxBuffer: 64 * 1024 * 1024 })
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function screenSize() {
  const [width, height] = need(adb('shell', 'wm size').toString().match(/(\d+)x(\d+)\s*$/)).slice(1).map(Number)
  return { width: need(width), height: need(height) }
}

async function screenshot(name: string) {
  const png = adb('exec-out', 'screencap', '-p')
  await sharp(png).resize({ height: 1000, withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(join(OUT, `${args.name}-${name}.jpg`))
}

/** The system Back: a swipe in from the left edge, or the Back key. */
function back() {
  const { height } = screenSize()
  if (args.gesture) adb('shell', `input swipe 2 ${Math.round(height / 2)} 500 ${Math.round(height / 2)} 250`)
  else adb('shell', 'input keyevent KEYCODE_BACK')
}

/** A real finger on an element (adb input), placed by a calibration tap the page measures and swallows. */
async function tapReal(page: Page, testid: string) {
  const box = need((await page.getByTestId(testid).first().boundingBox()))
  const { width, height } = screenSize()
  const at = { x: Math.round(width / 2), y: Math.round(height / 2) }
  const seen = page.evaluate(
    () =>
      new Promise<{ x: number; y: number; dpr: number }>((resolve) => {
        const swallow = (event: TouchEvent) => {
          event.preventDefault()
          event.stopImmediatePropagation()
          window.removeEventListener('touchstart', swallow, true)
          const touch = event.touches[0]
          if (!touch) throw new Error('expected a touch point')
          resolve({ x: touch.clientX, y: touch.clientY, dpr: devicePixelRatio })
        }
        window.addEventListener('touchstart', swallow, { capture: true, passive: false })
      }),
  )
  await sleep(200)
  adb('shell', `input tap ${at.x} ${at.y}`)
  const css = await seen
  const x = Math.round(at.x + (box.x + box.width / 2 - css.x) * css.dpr)
  const y = Math.round(at.y + (box.y + box.height / 2 - css.y) * css.dpr)
  adb('shell', `input tap ${x} ${y}`)
}

/** Goes to a page inside the app, as a link does (a new history entry, no reload). */
const push = (page: Page, path: string) =>
  page.evaluate((to) => (document.querySelector('#__nuxt') as unknown as { __vue_app__: { config: { globalProperties: { $router: { push(to: string): Promise<unknown> } } } } }).__vue_app__.config.globalProperties.$router.push(to), path)

/** Where the page is and what is open on it. */
const state = (page: Page) =>
  page.evaluate(() => ({
    path: location.pathname.replace(/^\/book\/(.{4}).*/, '/book/$1…'),
    open: [...document.querySelectorAll('[role="dialog"], [data-testid="search.query"]')]
      .map((el) => el.getAttribute('data-testid'))
      .join(','),
  }))

async function main() {
  const member = JSON.parse(readFileSync(join(OUT, 'member.json'), 'utf8'))
  adb('forward', 'tcp:9333', 'localabstract:chrome_devtools_remote')
  const browser = await chromium.connectOverCDP('http://localhost:9333')
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => candidate.url().startsWith(need(args.base)))
  if (!page) throw new Error('No tab of the app open')
  // tsx (esbuild, keepNames) wraps the functions inside page.evaluate in a `__name` helper the page lacks.
  await page.context().addInitScript('window.__name = (fn) => fn')
  await page.evaluate('window.__name = (fn) => fn')

  const tap = (testid: string) => (args.real ? tapReal(page, testid) : page.getByTestId(testid).first().click())
  const step = async (label: string, shot?: string) => {
    await sleep(1100)
    console.log(label.padEnd(34), JSON.stringify(await state(page)))
    if (shot) await screenshot(shot)
  }

  if (!args.menu) {
    // The owner's case: a cold `/book/` address opens the Book sheet over Home; an in-app Book address swaps the Book in the same sheet; Edit read over the sheet; Back.
    await page.goto(`${args.base}/book/${member.reading}`)
    await page.getByTestId('book.title').waitFor()
    await push(page, `/book/${member.finished}`)
    await page.getByTestId('history.edit').waitFor()
    await sleep(800)
    await tap('history.edit')
    await step('edit read open', '1-sheet')
    back()
    await step('back: Edit read closes, Book sheet stays', '2-after-back')
    // Close takes the Edit read sheet off again.
    await tap('history.edit')
    await step('edit read open again')
    await tap('editSession.close')
    await step('close')
    // A confirm over Edit read over the Book sheet: Back closes the confirm, then Edit read; the Book sheet stays.
    await tap('history.edit')
    await sleep(900)
    await tap('editSession.delete')
    await step('confirm over sheet', '3-confirm')
    back()
    await step('back: confirm closes')
    back()
    await step('back: Edit read closes')
    back()
    await step('back: Book sheet closes to Home')
    // Reopen the Book inside the app, then Search from the Book sheet: the Book closes and Search opens over Home; the first Back puts the keyboard away, as on a phone.
    await push(page, `/book/${member.reading}`)
    await page.getByTestId('book.title').waitFor()
    await tap('shell.tab.search')
    await sleep(600)
    adb('shell', 'input keyevent KEYCODE_BACK')
    await step('search open (keyboard down)', '4-search')
    back()
    await step('back: search closes to Home')
  }

  // The avatar on Home opens the Profile; Back is Home again.
  await push(page, '/')
  await page.getByTestId('shell.avatar').waitFor()
  await sleep(600)
  await tap('shell.avatar')
  await step('profile open')
  back()
  await step('back: Home again')
  await browser.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
