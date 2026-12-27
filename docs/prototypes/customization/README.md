# Customization, round 1: option tiles

These three variations on the original Option tiles mock compare ways to preview choices in Settings → Customization (`/profile/customization`). They share invented books, local fonts and a dark, English-only phone shell. The switcher and status line sit outside the 390 × 844 captures.

| Open | Screenshot | What to try |
| --- | --- | --- |
| [1. Illustrated tiles](index.html?idea=1) | [PNG](../../images/customization/1-illustrated-tiles.png) | Compare the Light and Dark tiles, square swatches and side-by-side layout illustrations. Pick Light to see the cards change colour. |
| [2. Live shelf](index.html?idea=2) | [PNG](../../images/customization/2-live-shelf.png) | Tap a spine under Currently reading, then try Depth. The same book stays open as you change the typeface, accent, glass or theme. The theme pair sits in the top bar and the palette uses round swatches. |
| [3. Colour focus](index.html?idea=3) | [PNG](../../images/customization/3-colour-focus.png) | Pick a wide swatch, then tap the large tile with the colour name and hex to fine-tune it. Compact layout illustrations sit beside their labels. |

## Shipped and proposed controls

Every signed-in member can already choose Dark mode, Glass (Strong, Medium or Off) and Reading cards (Accordion or Depth). List is the non-owner fallback, not a picker option. The mocks replace the shipped Dark mode switch with two choices, Light and Dark. There is no System option. Only the card previews change theme, not the phone shell.

The mocks propose two new settings:

- **Accent colour.** Choose one of five presets or tap the eyedropper or hex to open the native colour picker. The hex readout shows the exact selection. The controls and card previews update immediately. Very dark accents appear lighter on controls for contrast.
- **Book titles.** Compare Serif and Sans on the same title. Live shelf applies the choice to the open book and the spines.

We removed the global Percent/Pages control. The app shows page figures only for page-based progress on a Book with a known page count. Otherwise it shows a percentage.

Reset to defaults restores Dark, Strong, Accordion, Lamp (`#EFB768`) and Serif. Live shelf returns to *Nightfall*. These are mock defaults, not device or member defaults. Nothing persists across reloads or idea changes.

## Rerun

From the repository root with the web workspace dependencies and Playwright Chromium installed:

```sh
# Regenerate all three PNGs in docs/images/customization/.
node docs/prototypes/customization/shoot.cjs

# Optional loopback preview. Stop with Ctrl+C.
node docs/prototypes/customization/serve.cjs
```

Open [Illustrated tiles](http://127.0.0.1:41863/?idea=1), then use the switcher or set `?idea=2` or `?idea=3`. Each idea registers `window.Mocks[id](root, data, say)` and uses `window.MOCK` from `fixture.js`. Shared controls live in `mock.js` and `base.css`.

## Model note

A single Astra 6.3 sub-agent (`openai/gpt-6.3-astra`) produced this option-tiles revision.
