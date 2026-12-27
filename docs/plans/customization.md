# Customization

Owner decision (2026-12-27): the customization setting is **public**, not owner-only. Every signed-in member reaches it from Settings → **Customization** (`/profile/customization`). Both reading-card variants (Accordion and Depth) stay supported; the classical List is the everyday default for non-owners.

## Decisions

- **Theme** moves out of the Account group into Customization → Appearance. Options are **System · Light · Dark**. System is the existing `null` preference: the `libellus-theme` key and `<html data-theme>` are removed, so the device's appearance and theme-color tags decide again. Light and Dark store as before. The old switch's `toggle`/`nextPreference` remains in the store, unused by the UI.
- **Glass** moves out of the owner-only Owner group into the same Appearance section, public to every member, with **Strong · Medium · Off** unchanged (`libellus-glass`, `data-glass`).
- **Reading cards** moves out of Owner into Customization → Home with **List · Accordion · Depth**:
  - owner with no stored choice: `accordion` (the existing owner Home);
  - every other member with no stored choice: `list` (their familiar `ReadingCard` rows);
  - stored `accordion`/`depth` on the device stays valid for every member; `list` is the new stored value;
  - Reset clears `libellus-reading-layout`, so each member's own default applies again.
- Home renders `LazyHomeReadingGallery` only when `reading.length > 1 && cards.layout !== 'list'`; otherwise it keeps `UiListMotion` + `ReadingCard`. The gallery prop type is narrowed to `'accordion' | 'depth'`.
- **Owner** group keeps only Errors, Waitlist and Feedback. **Account** loses the Dark mode switch.
- **Reset to defaults** is a quiet secondary button at the bottom, immediate, no confirm (non-destructive, changeable back).

## Device-local and offline

All three preferences stay in localStorage on the device (no server writes, no offline disable) and survive sign-out like before:

| Preference | Key | Values |
| --- | --- | --- |
| Theme | `libellus-theme` | absent (System), `light`, `dark` |
| Glass | `libellus-glass` | `strong`, `medium`, `off` (legacy `full`/`light` map to `strong`/`medium`) |
| Reading cards | `libellus-reading-layout` | absent (member default), `list`, `accordion`, `depth` |

## Extensibility

The page renders its controls from the exported registries rather than hard-coded loops:

- `THEME_PREFERENCES` (`utils/theme.ts`), plus `preferenceFromOption`/`optionFromPreference`;
- `GLASS_LEVELS` (`utils/glass.ts`);
- `READING_LAYOUTS` (`stores/readingLayout.ts`).

Labels are localized per value in the page (`customization.themeOption.*`, `customization.glassOption.*`, `customization.readingLayoutOption.*`). A future variant is appended to its constant/type and given a renderer/label; the Customization page picks it up. No unimplemented future control is built into the production app.

## Tests and docs

- `web/tests/theme.test.ts`, `web/tests/glass.test.ts`, `web/tests/i18n-parity.test.ts`
- `web/e2e/settings.spec.ts`, `web/e2e/reading-gallery.spec.ts`, `web/e2e/customization.spec.ts`, `web/e2e/a11y.spec.ts`
- `docs/parity.md` (Settings, Customization, Theme, Home) and `docs/DESIGN.md` (Glass/Settings wording)
- Round-1 idea mocks: `docs/prototypes/customization/` (see its README)
