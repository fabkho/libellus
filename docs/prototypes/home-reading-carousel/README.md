# Currently reading: round 1

Which horizontal motion makes switching books easy without stacking three cards? These are throwaway English, dark-room mocks. Each starts on the same book. The jackets and data are fictional. Only the carousel and idea links work, not Update or the rest of Home.

Open [index.html](index.html) directly, no server needed. The idea links sit beside the phone on desktop and below it on narrow screens. Swipe or drag horizontally, scroll sideways on a trackpad, or use the left and right arrow keys. The system's reduced-motion preference skips the transitions.

| Local file | Try it | 390 × 844 |
| --- | --- | --- |
| [1. Accordion](index.html?idea=1) | Tap a spine to unfold it in place. The other spines show title and progress. | [PNG](../../images/home-reading-carousel/1-accordion.png) |
| [2. Depth carousel](index.html?idea=2) | Tap a receding edge or a dot to bring a book forward. | [PNG](../../images/home-reading-carousel/2-depth.png) |
| [3. Card swap](index.html?idea=3) | Use the index to send the front card behind the deck. | [PNG](../../images/home-reading-carousel/3-swap.png) |
| [4. Magnetic filmstrip](index.html?idea=4) | Pick a mini cover to lift it and slide the card into place. | [PNG](../../images/home-reading-carousel/4-filmstrip.png) |
| [5. Tabbed folio](index.html?idea=5) | Tap a title tab to turn the outgoing card like a page. | [PNG](../../images/home-reading-carousel/5-folio.png) |

The first three adapt the motion of Vue Bits' [Accordion Gallery](https://vue-bits.dev/components/accordion-gallery), [Depth Carousel](https://vue-bits.dev/components/depth-carousel) and [Card Swap](https://vue-bits.dev/components/card-swap). All five share the [Home card styles](../home-card/card.css). The first two trade some card width for visible neighbours.

From the repository root, run `node docs/prototypes/home-reading-carousel/shoot.cjs` to regenerate the PNGs. The script uses the web workspace's Playwright and installed Chromium. The page uses local fonts from `web/node_modules` when available and system fonts otherwise.
