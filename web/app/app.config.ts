import { artworkOf, coverChain, coverSizes, coverSrcset, type CoverSize } from './utils/cover'

// The UI base's icons are Lucide through @nuxt/icon (fabkho/ui README, "Icons"; docs/DESIGN.md, Icons), drawn
// offline from the layer's client bundle. `ui.icons` is still there for a drawing of BetterReads' own over a
// over a base name, or a choice's own drawing on the same 24-unit grid.
export default defineAppConfig({
  ui: {
    // The one rule for every `UiCover` (the base's `ui.cover`, README): where a cover's sizes come from. Apple's and
    // Open Library's URLs, the chain of sizes tried when one fails and the `srcset` are the app's; a prop of the
    // cover wins. `artworkOf` says which URLs are one artwork at other sizes (utils/cover.ts).
    cover: {
      sources: (src: string, size: string) => ({
        fallbacks: coverChain(src, size as CoverSize).filter((url) => url !== src),
        srcset: coverSrcset(src, size as CoverSize),
        sizes: coverSizes(size as CoverSize),
      }),
      artworkOf,
    },
    // The film grain as an inline SVG, not a `background-image`: Chrome counts the image as the LCP element
    // (docs/perf/client-1-startup.md F-12).
    ambient: { grain: 'inline' as const },
    icons: {
      accordion: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="3" width="11" height="18" rx="2"/><path d="M13 8h5m-5 3h5m-5 3h3"/>',
      depth: '<rect x="4" y="6" width="13" height="15" rx="2"/><rect x="10" y="3" width="10" height="15" rx="2"/><path d="M12.5 7h5m-5 3h4"/>',
    },
    // Every sheet stays on the base's legacy Cancel/Done header until the Book sheet opts in: the base's
    // `ui.sheet.headerMode` defaults to `legacy`, and existing sheets only change when the app flips it (A3).
    sheet: { headerMode: 'legacy' as const },
  },
})
