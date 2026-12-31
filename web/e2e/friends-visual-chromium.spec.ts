import { test } from './fixtures'
import { visualSpec } from './friends-visual-support'

test.use({
  browserName: 'chromium',
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
  reducedMotion: 'no-preference',
})

visualSpec()
