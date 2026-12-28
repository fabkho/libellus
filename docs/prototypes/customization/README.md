# Customization, round 1: option tiles

These three variations on the original Option tiles mock compare ways to preview choices in Settings → Customization (`/profile/customization`). They share invented books, local fonts and an English-only phone shell. The phone follows the device colour scheme by default; each mock has one theme control at the top right that switches between Light and Dark. All five 390 × 844 captures use a dark device colour scheme. The switchers and status line sit outside the captures.

Owner revision (2026-12-28): the Live shelf **State picker** is rejected and historical only, kept as a mock record here. Production `/profile/customization` previews the real, read-only Home reading gallery from Settings instead. See [docs/plans/customization.md](../../plans/customization.md) and [docs/parity.md](../../parity.md) (Customization).

| Open | Screenshot | What to try |
| --- | --- | --- |
| [1. Illustrated tiles](index.html?idea=1) | [PNG](../../images/customization/1-illustrated-tiles.png) | Compare square swatches and side-by-side layout illustrations. |
| [2. Live shelf](index.html?idea=2) | [Title tabs PNG](../../images/customization/2-live-shelf-title-tabs.png) | Try a shaded accent ball or the transparent hex picker. Compare the three Home card switches below. |
| [3. Colour focus](index.html?idea=3) | [PNG](../../images/customization/3-colour-focus.png) | Pick a wide swatch, then tap the tile with the colour name and hex to fine-tune it. |

## Currently reading in Live shelf

Use **Currently reading** beside the main switcher (below the phone on narrow screens) or open `?idea=2&reading=1|2|3`. Live shelf defaults to Title tabs. Ideas 1 and 3 ignore `reading`.

Each proposal is a simplified static mock of one full-size [Home](../../../web/app/pages/index.vue) [ReadingCard](../../../web/app/components/reading/Card.vue) with invented data: the markup and styles adapt [Home card V2](../home-card/v2-hierarchy.html) and its [CSS](../home-card/card.css), not the live Vue component. Each proposal has its own switch UI outside the card. Accordion and Gallery select the layout setting without drawing a gallery or changing the card.

| Proposal | Screenshot | What to try |
| --- | --- | --- |
| [1. Title tabs](index.html?idea=2&reading=1) | [PNG](../../images/customization/2-live-shelf-title-tabs.png) | Tap a title below *Nightfall* to jump straight to that book. Compare its cover light, page marks and percentage. |
| [2. Book pager](index.html?idea=2&reading=2) | [PNG](../../images/customization/2-live-shelf-book-pager.png) | Start on *Soundings*. Use the arrows beside Currently reading to step through the three books in either direction. |
| [3. State picker (historical)](index.html?idea=2&reading=3) | [PNG](../../images/customization/2-live-shelf-state-picker.png) | Rejected mock only: compare Just started, In progress, After update and Last page. |

Production now shows the real, read-only Home reading gallery: up to three newest current reads from the library, no fake books, no state select and no artificial states. Its preview follows the effective Home layout (plain list for the non-owner fallback with neither tile checked, owner Accordion, or the selected Accordion/Gallery gallery with tap, swipe and keyboard navigation; a single-card hint with one read, an empty hint with none), allows no links, actions, sheets, notices or writes, and reflects real progress, cover, title, accent, theme and font. The State picker remains historical only. Title tabs and Book pager remain mocks here.

The mock's own rules: Update previews a 24-page gain, Undo restores the previous page, and switching books discards the sample update. The menu and Finish explain their Home actions in the status line instead of opening app sheets. Glass changes the floating controls, not the cover glow.

## Shipped controls

Production ships what the mocks explored, with no intro on the page itself (a one-time "New features" intro on Home introduces Customization):

- **Theme** — the top-right moon/sun pill shows the resolved **Dark** or **Light** and switches to the opposite; with no choice stored it follows `prefers-color-scheme` live. There is no System option; Reset removes the choice and follows the device again.
- **Accent colour** — five shaded preset swatches matching the fixture (Lamp `#efb768`, Sage `#9cc58a`, Sky `#8fb8e8`, Iris `#bc9dea`, Rose `#ef9fae`) and a custom native colour picker whose readout is uppercase hex; the value is validated and stored lowercase as `#rrggbb` in `libellus-accent`. Controls use `accent`/`accentInk`/`accentSoft`, adjusted per theme for WCAG AA; never `star` or another palette.
- **Glass** — native tiles Strong, Medium or Off (from the same registry/storage). List is the non-owner reading-card fallback, not a picker option.
- **Reading cards** — the `h2` sits outside the frame like every section label; one framed `bg-surface-raised` component (`customization.preview`) holds the shared `UiIconSegments` row (Accordion or Gallery only; icons alone while inactive, icon and name on the chosen segment) and a live read-only preview aligned to the switch edges in the same frame, with no hairline between them. No Currently reading heading, count or Preview caption is shown; the preview follows Home's effective layout immediately.
- **Book titles** — Serif (default) or Sans, applied globally to the `book-title` utility; stored in `libellus-book-titles` with `data-book-titles="sans"` on `<html>`.
- **Reset to defaults** — resets all choices, removes all five device keys (`libellus-theme`, `libellus-glass`, `libellus-reading-layout`, `libellus-accent`, `libellus-book-titles`) and restores the member's default preview layout. Theme, accent and Book titles are restored before first paint. All device preferences survive sign-out.

The mocks keep their own mock-only defaults: Reset restores Strong, Accordion, Lamp (`#EFB768`) and Serif, and Live shelf restores the proposal's starting book and progress. Nothing persists across reloads or proposal switches in the mocks. We removed the global Percent/Pages control: the app shows page figures only for page-based progress on a Book with a known page count, otherwise a percentage.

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

A single Astra 6.3 sub-agent (`openai/gpt-6.3-astra`) produced the original option-tiles revision; the follow-device single theme control was added directly by the lead. Sol 6.2 (`openai/gpt-6.2-sol`) produced the earlier Currently reading exploration. Astra 6.3 (`openai/gpt-6.3-astra`) reworked it around the full-size Home ReadingCard and the three switches above. The State picker was rejected in the owner revision (2026-12-28) and is historical only.
