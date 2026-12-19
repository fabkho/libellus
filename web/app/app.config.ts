import { artworkOf, coverChain, coverSizes, coverSrcset, type CoverSize } from './utils/cover'

// The UI base's icons are Lucide through @nuxt/icon (fabkho/ui README, "Icons"; docs/DESIGN.md, Icons), drawn
// offline from the layer's client bundle. `ui.icons` is still there for a drawing of BetterReads' own over a
// base name (a name left out keeps the layer's drawing; 24-unit grid SVG markup); none today.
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
  },
})
