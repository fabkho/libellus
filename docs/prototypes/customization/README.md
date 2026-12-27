# Customization, round 1

How should Settings → Customization (`/profile/customization`) show more choices on a phone? These three static mocks use the same invented books, local fonts and dark, English-only phone shell. The idea switcher and status line sit outside the 390 × 844 captures.

| Open | Screenshot | What to try |
| --- | --- | --- |
| [1. Quiet rows](index.html?idea=1) | [PNG](../../images/customization/1-quiet-rows.png) | Appearance and Home follow the app's settings groups. Change Progress or Book titles to see an example under the row label. |
| [2. Live preview](index.html?idea=2) | [PNG](../../images/customization/2-live-preview.png) | Tap a book spine to bring it forward. Switch between Accordion and Depth, change the title type and progress display, or compare Glass levels on the miniature tab bar. |
| [3. Option tiles](index.html?idea=3) | [PNG](../../images/customization/3-option-tiles.png) | Dark mode sits in the top bar. Compare the glass samples, card layouts, progress formats and typefaces side by side before selecting one. |

## Shipped and proposed controls

Every signed-in member can already choose Dark mode, Glass (Strong, Medium or Off) and Reading cards (Accordion or Depth). List is the non-owner fallback, not a picker option. Dark mode is always a two-state switch: on for Dark, off for Light. The mock phone stays dark. The switch changes its icon, and idea 2 also changes the small sample beside Currently reading.

All three mocks add the same proposed controls:

- **Accent colour.** Tap a swatch to apply one of five presets. Tap the hex value beside the eyedropper to open the native colour picker. Selections update immediately. The hex value preserves the exact colour. Very dark choices appear lighter on controls for legibility.
- **Home cards.** Show progress as a percentage or page count. Set book titles in serif or sans-serif type.

Reset to defaults restores the shared fixture: Dark, Strong, Accordion, Lamp (`#EFB768`), Percent and Serif. The live preview returns to *Nightfall*. These are comparison defaults, not the app's device and member defaults. Nothing persists across reloads or idea changes.

## Rerun

From the repository root with the web workspace dependencies and Playwright Chromium installed:

```sh
# Regenerate all three PNGs in docs/images/customization/.
node docs/prototypes/customization/shoot.cjs

# Optional loopback preview. Stop with Ctrl+C.
node docs/prototypes/customization/serve.cjs
```

Open [Quiet rows](http://127.0.0.1:41863/?idea=1), then use the switcher or set `?idea=2` or `?idea=3`. Each idea registers `window.Mocks[id](root, data, say)` and uses `window.MOCK` from `fixture.js`. Shared controls live in `mock.js` and `base.css`.

## Model note

Astra 6.3 (`openai/gpt-6.3-astra`) produced the original mocks in three sub-agents, one per idea. One Astra 6.3 sub-agent revised all three together for this comparison.
