# Customization, round 1: option tiles

These three variations on the original Option tiles mock compare ways to preview choices in Settings → Customization (`/profile/customization`). They share invented books, local fonts and an English-only phone shell. The phone follows the device colour scheme by default; each mock has one theme control at the top right that switches between Light and Dark. All five 390 × 844 captures use a dark device colour scheme. The switchers and status line sit outside the captures.

| Open | Screenshot | What to try |
| --- | --- | --- |
| [1. Illustrated tiles](index.html?idea=1) | [PNG](../../images/customization/1-illustrated-tiles.png) | Compare square swatches and side-by-side layout illustrations. |
| [2. Live shelf](index.html?idea=2) | [Spine shelf PNG](../../images/customization/2-live-shelf-spine-shelf.png) | Try the live previews below. All three use round, shaded accent swatches and a quiet hex picker. |
| [3. Colour focus](index.html?idea=3) | [PNG](../../images/customization/3-colour-focus.png) | Pick a wide swatch, then tap the tile with the colour name and hex to fine-tune it. |

## Currently reading in Live shelf

Open Live shelf and use the **Currently reading** switcher next to the main idea switcher (below the phone on narrow screens), or set `?idea=2&reading=1|2|3`. Live shelf defaults to Spine shelf. Ideas 1 and 3 ignore `reading`.

| Proposal | Screenshot | What it tests |
| --- | --- | --- |
| [1. Spine shelf](index.html?idea=2&reading=1) | [PNG](../../images/customization/2-live-shelf-spine-shelf.png) | Can a compact shelf make all three books easy to find? Tap a spine to open that book in the centre. Depth brings the open card forward. |
| [2. Progress board](index.html?idea=2&reading=2) | [PNG](../../images/customization/2-live-shelf-progress-board.png) | Is it more useful to compare progress without opening each book? All three cards show page counts and progress. Tap a card to feature it; the bookmark follows. Accordion widens it and Depth lifts it. |
| [3. Page deck](index.html?idea=2&reading=3) | [PNG](../../images/customization/2-live-shelf-page-deck.png) | Does one full-width card make style and progress easier to judge? Browse with the arrows and drag **Try a page** to see how another position looks. The page edit is preview-only and stays with that book until Reset or reload. Depth stacks the neighbouring cards behind it. |

## Shipped and proposed controls

Every signed-in member can already choose Dark mode, Glass (Strong, Medium or Off) and Reading cards (Accordion or Depth). List is the non-owner fallback, not a picker option. Production keeps its two-state Dark mode switch; the mocks replace it with one control at the top right:

- with no choice stored, the mock reads `prefers-color-scheme` and shows the device's Light or Dark mode, so nothing has to be selected;
- the first tap stores the opposite of what is showing and switches the whole phone preview to the other token theme; later taps flip again;
- Reset to defaults clears that choice and follows the device again. There is no explicit System option.

The mocks propose two new settings:

- **Accent colour.** Choose one of five presets or tap the eyedropper or hex to open the native colour picker. The hex readout shows the exact selection. The controls and card previews update immediately. Very dark accents appear lighter on controls for contrast.
- **Book titles.** Compare Serif and Sans on the same title. Live shelf applies the choice to every title in its preview.

We removed the global Percent/Pages control. The app shows page figures only for page-based progress on a Book with a known page count. Otherwise it shows a percentage.

Reset to defaults clears the theme choice back to the device and restores Strong, Accordion, Lamp (`#EFB768`) and Serif. Live shelf returns to *Nightfall* and restores any sample-page edits. These are mock defaults, not device or member defaults. Nothing persists across reloads or proposal switches.

## Rerun

From the repository root with the web workspace dependencies and Playwright Chromium installed:

```sh
# Regenerate all five PNGs in docs/images/customization/.
node docs/prototypes/customization/shoot.cjs

# Optional loopback preview. Stop with Ctrl+C.
node docs/prototypes/customization/serve.cjs
```

`shoot.cjs` captures with a dark device colour scheme so the PNGs stay dark. Opening the preview in a browser follows your OS setting by default; use the top-right control or browser colour-scheme emulation to compare the other mode.

Open [Illustrated tiles](http://127.0.0.1:41863/?idea=1), then use the switcher or open [Live shelf](http://127.0.0.1:41863/?idea=2) or [Colour focus](http://127.0.0.1:41863/?idea=3). Each idea registers `window.Mocks[id](root, data, say, reading)` and uses `window.MOCK` from `fixture.js`. Shared controls live in `mock.js` and `base.css`.

## Model note

A single Astra 6.3 sub-agent (`openai/gpt-6.3-astra`) produced the original option-tiles revision; the follow-device single theme control was added directly by the lead. A Sol 6.2 sub-agent (`openai/gpt-6.2-sol`) produced the Currently reading exploration in Live shelf.
