# Customization

Owner decision (2026-12-27): the customization setting is **public**, not owner-only. Every signed-in member reaches it from Settings → **Customization** (`/profile/customization`). Both reading-card variants (Accordion and Depth) stay supported; the classical List remains the everyday fallback for non-owners (Reset returns them to it) but is not an option in the picker.

## Decisions

- **Dark mode** moves out of the Account group into Customization → Appearance and stays a **two-state switch** (Light or Dark, on/off), as before. Its first tap stores the opposite of what is showing; every later tap flips. The default with no stored preference is `null` (the device decides), and Reset to defaults clears `libellus-theme` and `<html data-theme>` back to that device default so the theme-color tags follow `prefers-color-scheme` again. The head declares `<meta name="color-scheme" content="light dark">` before paint (and `:root` carries the matching `color-scheme` per theme). There is no System option in the interface.
- **Glass** moves out of the owner-only Owner group into the same Appearance section, public to every member, with **Strong · Medium · Off** unchanged (`libellus-glass`, `data-glass`).
- **Reading cards** moves out of Owner into Customization → Home with **Accordion · Depth** only:
  - owner with no stored choice: `accordion` (the existing owner Home);
  - every other member with no stored choice: `list` (their familiar `ReadingCard` rows; no gallery option is selected until they choose one or Reset back to this default);
  - stored `accordion`/`depth` on the device stays valid for every member;
  - Reset clears `libellus-reading-layout`, so each member's own default applies again.
- Home renders `LazyHomeReadingGallery` only when `reading.length > 1 && cards.layout !== 'list'`; otherwise it keeps `UiListMotion` + `ReadingCard`. The gallery prop type is narrowed to `'accordion' | 'depth'`.
- **Owner** group keeps only Errors, Waitlist and Feedback. **Account** loses the Dark mode switch.
- **Reset to defaults** is a quiet secondary button at the bottom, immediate, no confirm (non-destructive, changeable back).

## Device-local and offline

All three preferences stay in localStorage on the device (no server writes, no offline disable) and survive sign-out like before:

| Preference | Key | Values |
| --- | --- | --- |
| Dark mode | `libellus-theme` | absent (device default), `light`, `dark` |
| Glass | `libellus-glass` | `strong`, `medium`, `off` (legacy `full`/`light` map to `strong`/`medium`) |
| Reading cards | `libellus-reading-layout` | absent (member default), `accordion`, `depth` |

## Extensibility and mocks

The page renders Glass and Reading cards from exported registries rather than hard-coded loops: `GLASS_LEVELS` (`utils/glass.ts`) and `READING_LAYOUTS` (`stores/readingLayout.ts`). Labels are localized per value (`customization.glassOption.*`, `customization.readingLayoutOption.*`). Dark mode uses the existing two-state switch and copy key `customization.theme` ("Dark mode" / "Dunkelmodus").

The [round-1 mocks](../prototypes/customization/README.md) compare three versions of the option tiles: Illustrated tiles, Live shelf and Colour focus. A single Light/Dark control at the top right stands in for the switch in the mocks only: with no explicit choice it follows the device colour scheme (`prefers-color-scheme`), the first tap switches to the other mode and Reset clears the choice back to the device. Glass and Reading cards keep their shipped choices, with no List option. The proposed controls are Accent colour (five presets and a custom picker) and Book titles (Serif or Sans). There is no global progress format: page figures depend on each Book's page count and how the member recorded progress. Live shelf keeps the shaded accent balls and quiet hex picker. Title tabs, Book pager and State picker (`?idea=2&reading=1|2|3`) are three simplified static mocks of Home's `ReadingCard`, each with a different switch UI under Currently reading. The mock leaves the card unchanged when selecting Accordion or Depth.

## Tests and docs

- `web/tests/theme.test.ts`, `web/tests/glass.test.ts`, `web/tests/i18n-parity.test.ts`
- `web/e2e/settings.spec.ts`, `web/e2e/reading-gallery.spec.ts`, `web/e2e/customization.spec.ts`, `web/e2e/a11y.spec.ts`
- `docs/parity.md` (Settings, Customization, Theme, Home) and `docs/DESIGN.md` (Themes/Settings wording)
- Round-1 idea mocks: `docs/prototypes/customization/` (see its README)
