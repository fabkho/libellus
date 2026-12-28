# Customization

Owner decision (2026-12-27): the customization setting is **public**, not owner-only. Every signed-in member reaches it from Settings → **Customization** (`/profile/customization`).

Owner revision (2026-12-28): the Live shelf **State picker** is rejected and historical only, kept as a [round-1 mock record](../prototypes/customization/README.md). The live Customization preview shows the real, read-only Home reading gallery. The same day adds the one-time "New features" introduction on Home: it queues after the reading-stats intro (`home-customization-2026-12`), covers accent colour and Glass, then Reading cards and Book titles in two tips, and its **Get me there** opens `/profile/customization`.

## Decisions

- **Pushed page**: public pushed screen from Settings; it has no intro of its own, and the one-time "New features" intro on Home introduces it (`feature-intro` in `docs/parity.md`); round Back falls back to `/profile/settings`. Top right, a moon/sun pill (`customization.theme`) shows the resolved theme, **Dark** or **Light**; a tap stores the opposite of what is showing, and later taps flip. With no stored `libellus-theme` it follows the device (`prefers-color-scheme`) live. There is **no System option**. Reset removes `libellus-theme` and `<html data-theme>`, so the device and the theme-color tags decide again.
- **Accent colour**: five shaded preset swatches matching the Live shelf fixture — **Lamp** `#efb768`, **Sage** `#9cc58a`, **Sky** `#8fb8e8`, **Iris** `#bc9dea`, **Rose** `#ef9fae` — and a custom pill with the uppercase hex readout (`#EFB768`) that opens the native colour picker (`input type="color"`). Values are validated and stored lowercase as `#rrggbb` in `libellus-accent`; absent means the design's lamp tokens. Controls and the preview use the `accent`/`accentInk`/`accentSoft` tokens, adjusted per theme (lighter on dark) so controls keep WCAG AA; never the `star` tokens or another palette. Reset removes the key.
- **Glass**: native tiles **Strong · Medium · Off** from `GLASS_LEVELS` (`libellus-glass`, `data-glass`; legacy `full`/`light` read as `strong`/`medium`); Reset removes the key (Strong).
- **Reading cards and live preview**: the `h2` Reading cards sits outside the frame like every section label; one framed `bg-surface-raised` card (`customization.preview`) holds the shared `UiIconSegments` row (**Accordion · Gallery**, only the chosen segment unfolds its label; the others are icons) from `READING_LAYOUTS`, and a live preview aligned to the switch edges **Accordion · Gallery only; no List option**. No Currently reading heading, count, Preview caption or hairline separator is shown: proximity and the shared frame make the relation clear. The preview draws up to three newest current reads from the member's library, never fake books. It follows the same effective layout as Home immediately, with a 3D fan between Accordion and Gallery (skipped under Reduce Motion): the plain list for the non-owner fallback (neither tile checked, caption `Preview · List`), owner Accordion, or the selected Accordion/Gallery layout; with two or more reads and Accordion or Gallery it draws the real Home gallery with tap, swipe and keyboard navigation (collapsed spines use a centred, lower tertiary percentage; the preview Gallery shadow is softened for the raised frame); with only one read it draws that single card with an explanatory hint (`customization.single`); with none it shows `customization.empty`. The preview is read-only: real progress, cover, title and gallery navigation, reflecting accent, theme and font, with no select, artificial states, notices, sheets, links, actions or writes. Defaults unchanged: owner `accordion`, every other member `list`; stored `accordion`/`depth` stay valid; Reset removes `libellus-reading-layout` and restores the member default. Home draws `LazyHomeReadingGallery` only when `reading.length > 1 && cards.layout !== 'list'`.
- **Book titles**: **Serif** (default) or **Sans** applies globally to the `book-title` utility; non-default `sans` is stored in `libellus-book-titles` and marked with `data-book-titles="sans"` on `<html>`; Reset removes the key and attribute.
- **Reset to defaults**: plain button at the bottom, immediate, no confirmation. Clears all five keys and restores the preview to the member's effective default layout.
- **Owner** group keeps only Errors, Waitlist and Feedback. **Account** loses the theme control. No System option, no List option.

## Device-local and offline

All five preferences stay in localStorage on the device (no server writes, no offline disable) and survive sign-out; theme, accent and Book titles are restored before first paint (`data-theme`, accent tokens, `data-book-titles`), and glass and reading layout apply on boot:

| Preference | Key | Values |
| --- | --- | --- |
| Theme | `libellus-theme` | absent (device default), `light`, `dark` |
| Glass | `libellus-glass` | absent (Strong), `medium`, `off` (legacy `full`/`light` map to `strong`/`medium`) |
| Reading cards | `libellus-reading-layout` | absent (member default), `accordion`, `depth` |
| Accent colour | `libellus-accent` | absent (lamp), lowercase `#rrggbb` |
| Book titles | `libellus-book-titles` | absent (serif), `sans` |

## Extensibility and mocks

The page renders Glass and Reading cards from the exported registries (`GLASS_LEVELS` in `utils/glass.ts`, `READING_LAYOUTS` in `stores/readingLayout.ts`) with localized labels (`customization.glassOption.*`, `customization.readingLayoutOption.*`); accent presets and title options use `customization.accentOption.*` and `customization.titlesOption.*`. The preview reuses the same effective-layout rule and read-only `ReadingCard`/`HomeReadingGallery` as Home. A future variant is one entry plus its renderer, tile art and label.

The [round-1 mocks](../prototypes/customization/README.md) remain a historical design record for Illustrated tiles, Live shelf and Colour focus. The Live shelf State picker is rejected and historical only; Title tabs and Book pager remain mocks (`?idea=2&reading=1|2`), and Ideas 1 and 3 ignore `reading`. There is no global progress format: page figures depend on each Book's page count and how the member recorded progress. Mock defaults (Accordion, Lamp, Serif, the starting book and progress) are mock-only; production has no stored choice for List members and its preview always uses the newest real current reads.

## Tests and docs

- `web/tests/theme.test.ts`, `web/tests/accent.test.ts`, `web/tests/bookTitles.test.ts`, `web/tests/glass.test.ts`, `web/tests/i18n-parity.test.ts`; the artificial reading-preview state test was removed with the State picker.
- `web/e2e/customization.spec.ts` (live preview effective layouts, hidden heading/count/caption, up to three real reads, single/empty hints, read-only, Reset), `web/e2e/reading-gallery.spec.ts` (gallery and preview navigation), `web/e2e/settings.spec.ts`, `web/e2e/a11y.spec.ts`
- `docs/parity.md` (Settings, Customization, Theme, Home) and `docs/DESIGN.md` (Themes, Tokens, Type, Settings)
- Round-1 mocks: `docs/prototypes/customization/` (see its README)
