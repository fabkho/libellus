# Customization, round 1: option tiles

These three variations on the original Option tiles mock compare ways to preview choices in Settings → Customization (`/profile/customization`). They share invented books, local fonts and an English-only phone shell. The phone follows the device colour scheme by default; each mock has one theme control at the top right that switches between Light and Dark. All five 390 × 844 captures use a dark device colour scheme. The switchers and status line sit outside the captures.

| Open | Screenshot | What to try |
| --- | --- | --- |
| [1. Illustrated tiles](index.html?idea=1) | [PNG](../../images/customization/1-illustrated-tiles.png) | Compare square swatches and side-by-side layout illustrations. |
| [2. Live shelf](index.html?idea=2) | [Title tabs PNG](../../images/customization/2-live-shelf-title-tabs.png) | Try a shaded accent ball or the transparent hex picker. Compare the three Home card switches below. |
| [3. Colour focus](index.html?idea=3) | [PNG](../../images/customization/3-colour-focus.png) | Pick a wide swatch, then tap the tile with the colour name and hex to fine-tune it. |

## Currently reading in Live shelf

Use **Currently reading** beside the main switcher (below the phone on narrow screens) or open `?idea=2&reading=1|2|3`. Live shelf defaults to Title tabs. Ideas 1 and 3 ignore `reading`.

Each proposal is a simplified static mock of one full-size [Home](../../../web/app/pages/index.vue) [ReadingCard](../../../web/app/components/reading/Card.vue) with invented data: the markup and styles adapt [Home card V2](../home-card/v2-hierarchy.html) and its [CSS](../home-card/card.css), not the live Vue component. Each proposal has its own switch UI outside the card. Accordion and Depth select the layout setting without drawing a gallery or changing the card.

| Proposal | Screenshot | What to try |
| --- | --- | --- |
| [1. Title tabs](index.html?idea=2&reading=1) | [PNG](../../images/customization/2-live-shelf-title-tabs.png) | Tap a title below *Nightfall* to jump straight to that book. Compare its cover light, page marks and percentage. |
| [2. Book pager](index.html?idea=2&reading=2) | [PNG](../../images/customization/2-live-shelf-book-pager.png) | Start on *Soundings*. Use the arrows beside Currently reading to step through the three books in either direction. |
| [3. State picker](index.html?idea=2&reading=3) | [PNG](../../images/customization/2-live-shelf-state-picker.png) | Open In progress above *Paper Moon*. Compare Just started, In progress, After update and Last page. Watch Update change to Undo or Finish. |

Update previews a 24-page gain. Undo restores the previous page. Switching books discards the sample update. The menu and Finish explain their Home actions in the status line instead of opening app sheets. Glass changes the floating controls, not the cover glow.

## Shipped and proposed controls

Every signed-in member can already choose Dark mode, Glass (Strong, Medium or Off) and Reading cards (Accordion or Depth). List is the non-owner fallback, not a picker option. Production keeps its two-state Dark mode switch; the mocks replace it with one control at the top right:

- with no choice stored, the mock reads `prefers-color-scheme` and shows the device's Light or Dark mode, so nothing has to be selected;
- the first tap stores the opposite of what is showing and switches the whole phone preview to the other token theme; later taps flip again;
- Reset to defaults clears that choice and follows the device again. There is no explicit System option.

The mocks propose two new settings:

- **Accent colour.** Choose one of five presets or tap the eyedropper or hex to open the native colour picker. The hex readout shows the exact selection. The controls and card previews update immediately. Very dark accents appear lighter on controls for contrast.
- **Book titles.** Compare Serif and Sans on the same title. Live shelf applies the choice to every title in its preview.

We removed the global Percent/Pages control. The app shows page figures only for page-based progress on a Book with a known page count. Otherwise it shows a percentage.

Reset to defaults clears the theme choice back to the device and restores Strong, Accordion, Lamp (`#EFB768`) and Serif. Live shelf restores the proposal's starting book and progress. These are mock defaults, not device or member defaults. Nothing persists across reloads or proposal switches.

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

A single Astra 6.3 sub-agent (`openai/gpt-6.3-astra`) produced the original option-tiles revision; the follow-device single theme control was added directly by the lead. Sol 6.2 (`openai/gpt-6.2-sol`) produced the earlier Currently reading exploration. Astra 6.3 (`openai/gpt-6.3-astra`) reworked it around the full-size Home ReadingCard and the three switches above.
