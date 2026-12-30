/**
 * Change edition on the book page (docs/MOTION.md, Change edition; #61): the
 * page stays the same page (utils/bookPageKey.ts) and the hero turns from the
 * old Book into the new one. The old cover, title, author and facts and what
 * the Book is about are copied the moment before the page draws the new Book
 * (`capture`, in a pre-flush watcher), and laid over the new ones (`play`):
 * the old ones fade out as the new ones fade in, over `standard`, the light
 * they throw turns from the old cover's colours to the new one's, and the
 * content below slides from where it was to where it is now (a longer title
 * pushes it down). With Reduce Motion nothing slides.
 *
 * The hero, ambient light and About section are explicit refs into an explicit
 * coordinate root (a standalone page root or a sheet body); geometry is relative
 * to that root. The change waits, holding the old Book on screen, until the
 * layers above this host have fallen away (never the Book/Search/parent layers
 * beneath it) and the new cover's image is decoded (so the cover never
 * cross-fades into its thumbhash), the decode at most twice `sheet`; then the
 * new cover is shown whatever it has, and fades its image in itself.
 * Interruptible: a new change, leaving the page or the page going away ends a
 * running one at once, the new Book in place.
 */
import type { Ref } from 'vue'
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { stillCovers } from '#layers/ui/app/utils/coverTilt'

type Parts = {
  /**
   * The coordinate root the copies are laid out in: the page's root on the
   * page, the body of the sheet in a sheet. Geometry is measured relative to it.
   */
  root: Readonly<Ref<HTMLElement | null>>
  /** The ambient light within the root (`.ambient`); its colours turn with the cover. */
  ambient: Readonly<Ref<HTMLElement | null>>
  /** The Book's About section within the root, when shown: the old text is laid here. */
  about: Readonly<Ref<HTMLElement | null>>
  /** The hero section (cover, title, author, facts). */
  hero: Readonly<Ref<HTMLElement | null>>
  /** Empty, last in the hero: the old hero is laid here, over the new one. */
  heroWas: Readonly<Ref<HTMLElement | null>>
  /** Empty, right after the ambient light: the old text about the Book is laid here. */
  pageWas: Readonly<Ref<HTMLElement | null>>
  /**
   * Whether a layer above this host is still on screen (open, or on its way
   * out). A standalone page has no layer of its own, so any modal
   * (`useModalShown()`); a sheet host passes whether the modal stack is above
   * its own layer (never the Book/Search/parent layers beneath it). The change
   * waits for these to leave, bounded only on the cover decode.
   */
  above: Readonly<Ref<boolean>>
}

type Captured = {
  /** The old hero, laid out as it was (a copy of the section with its content). */
  hero: HTMLElement
  /** The two colours of the old light (UiAmbient's `--pool-a`, `--pool-b`). */
  light: { a: string; b: string } | null
  /** What the old Book was about, laid out where it was. */
  about: HTMLElement | null
  /** Where the content after the hero began. */
  bottom: number
}

const COVER = '[data-cover]'
/** The parts of UiCover that fade by themselves (its image, the halo, the pool). */
const FADING = 'img, .halo, .pool'
/** IDREF attributes a dead copy must not keep: its ids are gone, and these must never name a live one. */
const IDREF_ATTRIBUTES = ['aria-activedescendant', 'aria-controls', 'aria-describedby', 'aria-details', 'aria-errormessage', 'aria-flowto', 'aria-labelledby', 'aria-owns', 'for', 'headers', 'list']

/** A dead copy: no ids, test IDs or cover marks (the flight looks for those), nothing to focus. */
function copyOf(element: Element): HTMLElement {
  const copied = element.cloneNode(true) as HTMLElement
  for (const node of [copied, ...copied.querySelectorAll('*')]) {
    node.removeAttribute('id')
    for (const attribute of IDREF_ATTRIBUTES) node.removeAttribute(attribute)
    node.removeAttribute('data-testid')
    node.removeAttribute('data-cover')
    node.removeAttribute('data-flight-hidden')
    if (node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1')
    if (node instanceof HTMLImageElement) {
      node.loading = 'eager'
      node.decoding = 'sync'
    }
  }
  return copied
}

/** An element's position inside the coordinate root, in its own content coordinates. */
function positionIn(root: HTMLElement, element: HTMLElement): { left: number; top: number } {
  const rootRect = root.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  return { left: rect.left - rootRect.left + root.scrollLeft, top: rect.top - rootRect.top + root.scrollTop }
}

export function useEditionChange(parts: Parts) {
  let captured: Captured | null = null
  let running: { animations: Animation[]; frame: number; quiet: HTMLElement[]; copies: HTMLElement[] } | null = null

  function liveContent(hero: HTMLElement): HTMLElement[] {
    return [...hero.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child !== parts.heroWas.value)
  }

  function after(hero: HTMLElement): HTMLElement[] {
    const all: HTMLElement[] = []
    for (let next = hero.nextElementSibling; next; next = next.nextElementSibling) if (next instanceof HTMLElement) all.push(next)
    return all
  }

  /** The new Book in place at once: copies gone, nothing moving. */
  function finish() {
    captured = null
    if (!running) return
    cancelAnimationFrame(running.frame)
    for (const animation of running.animations) animation.cancel()
    for (const element of running.quiet) element.style.transition = ''
    for (const copy of running.copies) copy.remove()
    running = null
  }

  /** The old Book as it is on screen, the moment before the page draws the new one. */
  function capture() {
    finish()
    // The old hero is copied as it stands: never mid-lean (utils/coverTilt.ts).
    stillCovers()
    const hero = parts.hero.value
    const root = parts.root.value
    if (!hero || !root) return
    const was = copyOf(hero)
    // Laid out as the hero was: the section itself, at its width, from its top left.
    was.querySelector(':scope > [data-edition-was]')?.remove()
    Object.assign(was.style, { position: 'absolute', left: '0', top: '0', width: `${hero.offsetWidth}px`, margin: '0' })
    registerLight()
    const ambient = parts.ambient.value
    const lit = ambient && getComputedStyle(ambient)
    const aboutNow = parts.about.value
    let about: HTMLElement | null = null
    if (aboutNow) {
      about = copyOf(aboutNow)
      const at = positionIn(root, aboutNow)
      about.style.position = 'absolute'
      about.style.margin = '0'
      about.style.left = `${at.left}px`
      about.style.top = `${at.top}px`
      about.style.width = `${aboutNow.offsetWidth}px`
    }
    const light = lit ? { a: lit.getPropertyValue('--pool-a').trim(), b: lit.getPropertyValue('--pool-b').trim() } : null
    captured = { hero: was, light, about, bottom: positionIn(root, hero).top + hero.offsetHeight }
  }

  /** The new Book is drawn: lay the old one over it and turn one into the other. */
  function play() {
    const old = captured
    captured = null
    const hero = parts.hero.value
    const heroWas = parts.heroWas.value
    const pageWas = parts.pageWas.value
    const root = parts.root.value
    if (!old || !hero || !heroWas || !pageWas || !root) return

    const reduced = prefersReducedMotion()
    const duration = durationToken('standard')
    const easing = easingToken('standard')
    const animations: Animation[] = []
    const fade = (element: Element, from: number, to: number) => {
      const animation = element.animate([{ opacity: from }, { opacity: to }], { duration, easing, fill: 'both' })
      animation.pause()
      animations.push(animation)
    }

    heroWas.appendChild(old.hero)
    const copies = [old.hero]
    if (old.about) {
      pageWas.appendChild(old.about)
      copies.push(old.about)
    }
    const ambient = parts.ambient.value
    const about = parts.about.value
    // The old hero fades out, the new one in.
    fade(old.hero, 1, 0)
    for (const element of liveContent(hero)) fade(element, 0, 1)
    // The light turns from the old colours to the new (to whatever they are by then: the
    // Placeholder's cloth is known a render later). Not a fade: the light's grain blends
    // with the page, and an element fading is drawn on its own.
    if (ambient && old.light?.a && old.light.b) {
      const animation = ambient.animate([{ offset: 0, '--pool-a': old.light.a, '--pool-b': old.light.b }], { duration, easing, fill: 'both' })
      animation.pause()
      animations.push(animation)
    }
    // What the Book is about is the edition's too: the old text fades out where it was, the new one in.
    if (old.about) fade(old.about, 1, 0)
    if (about) fade(about, 0, 1)
    // The content below holds where it began, then slides to where it begins now
    // (with Reduce Motion it takes its place at once, as the cross-fade starts).
    const shift = old.bottom - (positionIn(root, hero).top + hero.offsetHeight)
    const slides: Animation[] = []
    if (shift)
      for (const element of after(hero)) {
        const animation = element.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration, easing, fill: 'both' })
        animation.pause()
        slides.push(animation)
      }
    if (!reduced) animations.push(...slides)

    // The new cover fades its image in by itself; under the old one it shows at once instead.
    const cover = hero.querySelector<HTMLElement>(COVER)?.parentElement ?? null
    const quiet = cover ? [...cover.querySelectorAll<HTMLElement>(FADING)] : []
    for (const element of quiet) element.style.transition = 'none'

    const motion = { animations: [...animations, ...(reduced ? slides : [])], frame: 0, quiet, copies }
    running = motion
    const until = performance.now() + 2 * durationToken('sheet')
    const go = () => {
      for (const element of quiet) element.style.transition = ''
      if (reduced) for (const animation of slides) animation.cancel()
      for (const animation of animations) animation.play()
      void Promise.all(animations.map((animation) => animation.finished)).then(
        () => running === motion && finish(),
        () => undefined,
      )
    }
    const wait = () => {
      if (running !== motion) return
      const ready = !cover || coverIn(cover)
      if (!parts.above.value && (ready || performance.now() > until)) go()
      else motion.frame = requestAnimationFrame(wait)
    }
    wait()
  }

  onBeforeRouteLeave(() => finish())
  onBeforeUnmount(() => finish())

  return { capture, play, finish }
}

let lightRegistered = false

/**
 * The light's two colours as colours, so they can be animated from one to the
 * other (unregistered custom properties only flip). Registered once, when an
 * edition first changes; the values UiAmbient and UiCover give them are colours.
 */
function registerLight() {
  if (lightRegistered || typeof CSS === 'undefined' || !('registerProperty' in CSS)) return
  lightRegistered = true
  for (const name of ['--pool-a', '--pool-b'])
    try {
      CSS.registerProperty({ name, syntax: '<color>', inherits: false, initialValue: 'transparent' })
    } catch {
      // Registered already (a reload in development): as good.
    }
}

/** The cover shows its image for good (or the cloth, which has none to wait for). */
function coverIn(cover: HTMLElement): boolean {
  const image = cover.querySelector(`${COVER} > img`)
  if (!(image instanceof HTMLImageElement)) return true
  return image.complete && image.naturalWidth > 0 && getComputedStyle(image).opacity === '1'
}
