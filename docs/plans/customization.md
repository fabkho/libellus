# Customization

Owner decision (2026-12-27): the customization setting is **public**, not owner-only. Every signed-in member reaches it from Settings → **Customization** (`/profile/customization`).

Owner decision (2026-12-28): the [Live shelf State picker](../images/customization/2-live-shelf-state-picker.png) is implemented on `/profile/customization`. Title tabs and Book pager remain [prototypes](../prototypes/customization/README.md).

## Decisions

- **Pushed page**: public pushed screen from Settings, **no intro**; round Back falls back to `/profile/settings`. Top right, a moon/sun pill (`customization.theme`) shows the resolved theme, **Dark** or **Light**; a tap stores the opposite of what is showing, and later taps flip. With no stored `libellus-theme` it follows the device (`prefers-color-scheme`) live. There is **no System option**. Reset removes `libellus-theme` and `<html data-theme>`, so the device and the theme-color tags decide again.
- **Accent colour**: five shaded preset swatches matching the Live shelf fixture — **Lamp** `#efb768`, **Sage** `#9cc58a`, **Sky** `#8fb8e8`, **Iris** `#bc9dea`, **Rose** `#ef9fae` — and a custom pill with the uppercase hex readout (`#EFB768`) that opens the native colour picker (`input type="color"`). Values are validated and stored lowercase as `#rrggbb` in `libellus-accent`; absent means the design's lamp tokens. Controls and the preview use the `accent`/`accentInk`/`accentSoft` tokens, adjusted per theme (lighter on dark) so controls keep WCAG AA; never the `star` tokens or another palette. Reset removes the key.
- **Glass**: native tiles **Strong · Medium · Off** from `GLASS_LEVELS` (`libellus-glass`, `data-glass`; legacy `full`/`light` read as `strong`/`medium`); Reset removes the key (Strong).
- **Reading cards**: native tiles **Accordion · Depth** only from `READING_LAYOUTS`; **no List option**. Defaults unchanged: owner `accordion`, every other member `list` (the fallback; neither gallery tile is checked until they choose or Reset). Stored `accordion`/`depth` stay valid; Reset removes `libellus-reading-layout`. Home draws `LazyHomeReadingGallery` only when `reading.length > 1 && cards.layout !== 'list'`.
- **Live preview (State picker)**: non-destructive, using the newest open read (`library.reading[0]`) and the actual `ReadingCard` (`components/reading/Card.vue`); with nothing being read, a quiet localized empty line (`customization.empty`). A native `<select>` (`customization.state`) offers `start`, `reading` (default), `updated`, `end` with the mock's labels: Just started, In progress, After update, Last page. **Update** previews `+24 pages` clamped to the book's total (percent-only progress: `+10 points`, clamped to 100) and shows the gain; **Undo** restores the previous start/reading progress; selecting another state discards the preview update. Card links are inert; the ⋯ menu and **Finish** explain their Home actions on tap (`customization.menuHint`, `customization.finishHint`) without opening sheets or writing. Glass and Reading cards do not change the preview.
- **Book titles**: **Serif** (default) or **Sans** applies globally to the `book-title` utility; non-default `sans` is stored in `libellus-book-titles` and marked with `data-book-titles="sans"` on `<html>`; Reset removes the key and attribute.
- **Reset to defaults**: plain button at the bottom, immediate, no confirmation. Clears all five keys and restores the preview to In progress.
- **Owner** group keeps only Errors, Waitlist and Feedback. **Account** loses the theme control. No intro, no System option, no List option.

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

The page renders Glass and Reading cards from the exported registries (`GLASS_LEVELS` in `utils/glass.ts`, `READING_LAYOUTS` in `stores/readingLayout.ts`) with localized labels (`customization.glassOption.*`, `customization.readingLayoutOption.*`); accent presets and title options use `customization.accentOption.*` and `customization.titlesOption.*`. A future variant is one entry plus its renderer/label.

The [round-1 mocks](../prototypes/customization/README.md) remain for Illustrated tiles, Live shelf and Colour focus. Live shelf's State picker is now the production design; Title tabs and Book pager remain mocks (`?idea=2&reading=1|2`), and Ideas 1 and 3 ignore `reading`. There is no global progress format: page figures depend on each Book's page count and how the member recorded progress. Mock defaults (Accordion, Lamp, Serif, the starting book and progress) are mock-only; production has no stored choice for List members and its preview always uses the newest real open read.

## Tests and docs

- `web/tests/theme.test.ts`, `web/tests/accent.test.ts`, `web/tests/bookTitles.test.ts`, `web/tests/glass.test.ts`, `web/tests/i18n-parity.test.ts`
- `web/e2e/settings.spec.ts`, `web/e2e/reading-gallery.spec.ts`, `web/e2e/customization.spec.ts`, `web/e2e/a11y.spec.ts`
- `docs/parity.md` (Settings, Customization, Theme, Home) and `docs/DESIGN.md` (Themes, Tokens, Type, Settings)
- Round-1 mocks: `docs/prototypes/customization/` (see its README)
