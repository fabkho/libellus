# Customization, round 1: option tiles

These three variations on the original Option tiles mock compare ways to preview choices in Settings → Customization (`/profile/customization`). They share invented books, local fonts and an English-only phone shell. The phone follows the device colour scheme by default; each mock has one theme control at the top right that switches between Light and Dark. The three 390 × 844 captures use a dark device colour scheme. The switcher and status line sit outside the captures.

| Open | Screenshot | What to try |
| --- | --- | --- |
| [1. Illustrated tiles](index.html?idea=1) | [PNG](../../images/customization/1-illustrated-tiles.png) | Compare the square swatches and side-by-side layout illustrations. The top-right theme control follows your device until tapped, then switches the whole preview between Dark and Light. |
| [2. Live shelf](index.html?idea=2) | [PNG](../../images/customization/2-live-shelf.png) | Tap a spine under Currently reading, then try Depth. The same book stays open as you change the typeface, accent, glass or theme. The single theme control sits in the top bar and the palette uses round swatches. |
| [3. Colour focus](index.html?idea=3) | [PNG](../../images/customization/3-colour-focus.png) | Pick a wide swatch, then tap the large tile with the colour name and hex to fine-tune it. Compact layout illustrations sit beside their labels. The top-right theme control follows the device until tapped. |

## Shipped and proposed controls

Every signed-in member can already choose Dark mode, Glass (Strong, Medium or Off) and Reading cards (Accordion or Depth). List is the non-owner fallback, not a picker option. Production keeps its two-state Dark mode switch; the mocks replace it with one control at the top right:

- with no choice stored, the mock reads `prefers-color-scheme` and shows the device's Light or Dark mode, so nothing has to be selected;
- the first tap stores the opposite of what is showing and switches the whole phone preview to the other token theme; later taps flip again;
- Reset to defaults clears that choice and follows the device again. There is no explicit System option.

The mocks propose two new settings:

- **Accent colour.** Choose one of five presets or tap the eyedropper or hex to open the native colour picker. The hex readout shows the exact selection. The controls and card previews update immediately. Very dark accents appear lighter on controls for contrast.
- **Book titles.** Compare Serif and Sans on the same title. Live shelf applies the choice to the open book and the spines.

We removed the global Percent/Pages control. The app shows page figures only for page-based progress on a Book with a known page count. Otherwise it shows a percentage.

Reset to defaults clears the theme choice back to the device and restores Strong, Accordion, Lamp (`#EFB768`) and Serif. Live shelf returns to *Nightfall*. These are mock defaults, not device or member defaults. Nothing persists across reloads or idea changes.

## Rerun

From the repository root with the web workspace dependencies and Playwright Chromium installed:

```sh
# Regenerate all three PNGs in docs/images/customization/.
node docs/prototypes/customization/shoot.cjs

# Optional loopback preview. Stop with Ctrl+C.
node docs/prototypes/customization/serve.cjs
```

`shoot.cjs` captures with a dark device colour scheme so the PNGs stay dark. Opening the preview in a browser follows your OS setting by default; use the top-right control or browser colour-scheme emulation to compare the other mode.

Open [Illustrated tiles](http://127.0.0.1:41863/?idea=1), then use the switcher or set `?idea=2` or `?idea=3`. Each idea registers `window.Mocks[id](root, data, say)` and uses `window.MOCK` from `fixture.js`. Shared controls live in `mock.js` and `base.css`.

## Model note

A single Astra 6.3 sub-agent (`openai/gpt-6.3-astra`) produced this option-tiles revision; the follow-device single theme control was added directly by the lead.
