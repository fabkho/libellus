# Currently reading: touch comparison

Use [Accordion](index.html?idea=1) and [Depth](index.html?idea=2) on a phone. The switch at the top keeps the selected book and its page. Only the sample library changes, and reloading resets it.

From the repository root, `node docs/prototypes/home-reading-carousel/serve.cjs` serves the demo at `http://127.0.0.1:41863/`. For a phone on the same trusted Wi-Fi, pass the computer's Wi-Fi IPv4 address as the only argument, then open the printed URL on the phone. On a Mac with Wi-Fi on en0:

```sh
node docs/prototypes/home-reading-carousel/serve.cjs "$(ipconfig getifaddr en0)"
```

This is an unauthenticated HTTP preview. It serves only the mock files, shared styles and fonts. Stop it with Ctrl+C when finished.

- Drag slowly, reverse before lifting, or flick. Vertical movement scrolls Home. Accordion stops at the ends. Depth wraps with at least three books.
- Tap Update, change the page and save. Try Last page, then Finish. Tap a Want to read cover to start it. Undo reverses the most recent change.
- The sliders icon opens sample counts, half speed and reset. Six books includes a long title and a book on its last page.
- Tune Accordion tap duration under the live cards (200–1200 ms, default 600). The −/+ buttons adjust by 10 ms. The URL remembers your base duration, e.g. `?idea=1&ms=540`. Half speed doubles the displayed time. Swipes still track the finger directly. Reduced motion skips animation.

## Reference shots

Ideas 3–5 remain first-round sketches. Their library actions are inert.

| Local file | Try it | 390 × 844 |
| --- | --- | --- |
| [1. Accordion](index.html?idea=1) | Tap a spine to unfold it in place. The other spines show title and progress. | [PNG](../../images/home-reading-carousel/1-accordion.png) |
| [2. Depth carousel](index.html?idea=2) | Tap a receding edge or a dot to bring a book forward. | [PNG](../../images/home-reading-carousel/2-depth.png) |
| [3. Card swap](index.html?idea=3) | Use the index to send the front card behind the deck. | [PNG](../../images/home-reading-carousel/3-swap.png) |
| [4. Magnetic filmstrip](index.html?idea=4) | Pick a mini cover to lift it and slide the card into place. | [PNG](../../images/home-reading-carousel/4-filmstrip.png) |
| [5. Tabbed folio](index.html?idea=5) | Tap a title tab to turn the outgoing card like a page. | [PNG](../../images/home-reading-carousel/5-folio.png) |

The first three adapt the motion of Vue Bits' [Accordion Gallery](https://vue-bits.dev/components/accordion-gallery), [Depth Carousel](https://vue-bits.dev/components/depth-carousel) and [Card Swap](https://vue-bits.dev/components/card-swap). All five share the [Home card styles](../home-card/card.css). The first two trade some card width for visible neighbours.

From the repository root, run `node docs/prototypes/home-reading-carousel/shoot.cjs` to regenerate the PNGs. The script uses the web workspace's Playwright and installed Chromium. The page uses local fonts from `web/node_modules` when available and system fonts otherwise.
