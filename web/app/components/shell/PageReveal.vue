<script setup lang="ts">
// The first-load page entrance (docs/MOTION.md, Page entrance): on a fresh
// document load the first signed-in page enters once, quietly, as one timeline.
// Every unit the page stages — explicit `data-page-reveal-item` markers where a
// screen has its own parts (Home's header pieces, stats, cards, covers, tally,
// sections), the page's top-level blocks elsewhere — fades in and rises the last
// `xs` over `standard` on the `standard` curve, 60 ms (two fifths of `quick`)
// apart, capped at ten steps (600 ms of delay; under 900 ms in all).
//
// The page component is the slot, together with `ShellHeader` (which marks its
// own parts): one wrapper (`display: contents`, so it lays nothing out) carries
// `data-moving` while any part is still animating, so the flows that wait for
// nothing moving (`untilStill`) and an accessibility scan never read the page
// half way. Parts that arrive after the first content (Home's next-tick lists,
// the lazy gallery, the reading stats and tally's goal from their RPC, the
// social sections) are observed and join the same entrance: while an animation
// runs they take the next step of its timeline, and after it has landed a new
// batch starts its own short stagger from zero, with the same curve and travel.
// A fixed/immersive root (a thread, the shelf) is left untouched. The observer
// stops at the member's first interaction (then the page is hers, and the
// widgets' own arrivals take over) and everything stops on a route change or
// unmount; it is never re-run on a tab switch, a push, Back or a kept-alive
// page, and Reduce Motion skips it entirely.
import { durationToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { PAGE_REVEAL_MAX_STEPS, pageRevealActive, revealStep, takePageReveal } from '~/utils/pageReveal'

/** What a screen opts in as one unit of the entrance. */
const ITEM = '[data-page-reveal-item]'
/** Animation marker on a tagged unit: a plain attribute, not a class, so a Vue `:class` patch cannot strip it. */
const BLOCK = 'data-page-reveal-block'
/** The layout's header, whose marked parts enter with the page (not a page block of its own). */
const HEADER = '[data-page-reveal-header]'

/** Safety-net grace on top of an item's delay + duration before the cleanup timer lands it: a hidden tab or a cut marker, generous so slow frames never beat animationend. */
const SAFETY_GRACE_MS = 1000
const route = useRoute()
const host = ref<HTMLElement | null>(null)

let closed = false
let watching = false
let observer: MutationObserver | undefined
let stopRoute: (() => void) | undefined
let stopInteraction: (() => void) | undefined
let stepMs = 0
let durationMs = 0
let waveStart = 0
let nextIndex = 0
const pending = new Set<HTMLElement>()
const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
/** Elements already given their one entrance. */
const revealed = new WeakSet<HTMLElement>()
/** Markers a tagged parent already carries (their arrival is the parent's); never tagged on their own. */
const covered = new WeakSet<HTMLElement>()

function isRevealable(el: HTMLElement): boolean {
  // Known overlays, portals and skip zones: an ambient light, a screen-reader-only
  // line, an already arriving widget, a dialog, an aria-hidden layer or the page's
  // own fixed top bar. An open UiReveal wrapper is a normal block; a marked unit
  // inside one is the unit.
  if (el.matches('.ambient, .sr-only, .arrive, [data-top-bar], [role="dialog"], [aria-hidden="true"]')) return false
  if (el.hasAttribute('data-moving')) return false
  if (el.querySelector('[data-top-bar]')) return false
  const style = getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  if (style.position === 'fixed' || style.position === 'sticky' || style.position === 'absolute') return false
  // Already animating on its own (a wave, a page's own fade): leave it be.
  if (style.animationName && style.animationName !== 'none') return false
  return true
}

function isFixedRoot(root: HTMLElement): boolean {
  const position = getComputedStyle(root).position
  return position === 'fixed' || position === 'sticky' || position === 'absolute'
}

/** The page's roots in the slot, without the layout's header. */
function pageRoots(hostEl: HTMLElement): HTMLElement[] {
  return Array.from(hostEl.children).filter(
    (node): node is HTMLElement => node instanceof HTMLElement && !node.matches(HEADER),
  )
}

/** A top-level block of a page that has no explicit markers of its own. */
function blockEligible(el: HTMLElement): boolean {
  if (el.matches(ITEM) || el.matches(HEADER)) return false
  // A block that stages its parts with markers is not a unit itself: the marked parts are.
  if (el.querySelector(ITEM)) return false
  return isRevealable(el)
}

/**
 * The generic fallback blocks: the page root's direct element children, or the
 * roots themselves for a fragment page (or a single leaf root with text).
 */
function fallbackBlocks(roots: HTMLElement[]): HTMLElement[] {
  if (!roots.length) return []
  if (roots.length === 1) {
    const root = roots[0]
    if (!root) return []
    if (root.matches(ITEM)) return []
    const children = Array.from(root.children).filter((node): node is HTMLElement => node instanceof HTMLElement)
    if (children.length) return children.filter(blockEligible)
    return root.textContent?.trim() && blockEligible(root) ? [root] : []
  }
  return roots.filter(blockEligible)
}

/**
 * Explicit markers not yet revealed, skipping a marker that is a descendant of
 * another marker tagged in this same pass (the parent carries it); a marker
 * inserted later inside an already revealed parent (the tally's goal caption
 * arriving from its RPC) is its own arrival.
 */
function explicitItems(hostEl: HTMLElement): HTMLElement[] {
  const chosen: HTMLElement[] = []
  const batch = new Set<HTMLElement>()
  for (const el of Array.from(hostEl.querySelectorAll<HTMLElement>(ITEM))) {
    if (revealed.has(el) || pending.has(el) || covered.has(el) || !el.isConnected) continue
    const parent = el.parentElement?.closest<HTMLElement>(ITEM)
    if (parent && !covered.has(parent)) {
      if (batch.has(parent)) {
        continue
      }
      if (!pending.has(parent) && !revealed.has(parent)) continue
    }
    if (!isRevealable(el)) continue
    chosen.push(el)
    batch.add(el)
  }
  return chosen
}

function compareOrder(a: HTMLElement, b: HTMLElement): number {
  if (a === b) return 0
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
}

function coverDescendants(el: HTMLElement) {
  for (const child of Array.from(el.querySelectorAll<HTMLElement>(ITEM))) covered.add(child)
}

function onAnimationEnd(event: AnimationEvent) {
  const el = event.currentTarget as HTMLElement | null
  if (!el || event.target !== el || event.animationName !== 'page-reveal') return
  land(el)
}

function land(el: HTMLElement) {
  if (!pending.has(el)) return
  pending.delete(el)
  el.removeEventListener('animationend', onAnimationEnd)
  const timer = timers.get(el)
  if (timer !== undefined) {
    clearTimeout(timer)
    timers.delete(el)
  }
  el.removeAttribute(BLOCK)
  el.style.removeProperty('--page-reveal-delay')
  el.style.removeProperty('--page-reveal-index')
  if (!pending.size) host.value?.removeAttribute('data-moving')
}

function pruneDetached() {
  for (const el of Array.from(pending)) {
    if (!el.isConnected) land(el)
  }
}

function tag(items: HTMLElement[]) {
  if (!items.length) return
  const now = performance.now()
  if (!pending.size) {
    waveStart = now
    nextIndex = 0
  }
  const maxDelay = PAGE_REVEAL_MAX_STEPS * stepMs
  let elapsed = now - waveStart
  if (pending.size && elapsed >= maxDelay) {
    // A hidden tab or a long stall let the previous wave run past its last
    // step: start this batch its own wave rather than bunch it at delay zero.
    waveStart = now
    nextIndex = 0
    elapsed = 0
  }
  // Stay in the visual order of the running timeline: the next item lands at
  // its step or, if that slot has already passed, at the next step from now.
  const base = pending.size ? Math.max(nextIndex, Math.ceil(elapsed / stepMs)) : 0
  let offset = 0
  for (const el of items) {
    if (revealed.has(el) || pending.has(el)) continue
    const step = Math.min(base + offset, PAGE_REVEAL_MAX_STEPS)
    const delay = Math.max(0, step * stepMs - elapsed)
    offset++
    revealed.add(el)
    pending.add(el)
    // These custom properties live beside a Vue `:style` binding (it patches only its own keys, never the rest of the style attribute).
    el.style.setProperty('--page-reveal-index', String(revealStep(step)))
    el.style.setProperty('--page-reveal-delay', `${Math.round(delay)}ms`)
    el.setAttribute(BLOCK, '')
    el.addEventListener('animationend', onAnimationEnd)
    coverDescendants(el)
    // A safety net: an animation that truly never starts or ends (a hidden tab,
    // a cut marker) still lands after its own time; only the cleanup timer, not
    // a motion value. The grace is generous so a slow frame never fires it
    // before animationend (every animation is fill both and will end).
    timers.set(el, setTimeout(() => land(el), delay + durationMs + SAFETY_GRACE_MS))
  }
  nextIndex = base + offset
  if (pending.size) host.value?.setAttribute('data-moving', '')
}

function scan() {
  if (closed || !watching || !host.value) return
  const hostEl = host.value
  const roots = pageRoots(hostEl)
  // A fixed/immersive page root is left alone altogether (the thread, the shelf).
  const first = roots[0]
  if (roots.length === 1 && first && isFixedRoot(first)) {
    close()
    return
  }
  pruneDetached()
  const items = [...explicitItems(hostEl), ...fallbackBlocks(roots)].filter((item, index, all) => all.indexOf(item) === index)
  if (!items.length) return
  items.sort(compareOrder)
  tag(items)
}

function stopWatching() {
  if (!watching) return
  watching = false
  observer?.disconnect()
  observer = undefined
  stopInteraction?.()
  stopInteraction = undefined
  // Later widgets animate themselves (ReadingStats, Tally's goal); what is
  // already in flight finishes on its timers.
  pageRevealActive.value = false
}

function close() {
  if (closed) return
  closed = true
  stopWatching()
  stopRoute?.()
  stopRoute = undefined
  for (const el of Array.from(pending)) {
    el.removeEventListener('animationend', onAnimationEnd)
    el.removeAttribute(BLOCK)
    el.style.removeProperty('--page-reveal-delay')
    el.style.removeProperty('--page-reveal-index')
  }
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  pending.clear()
  host.value?.removeAttribute('data-moving')
  pageRevealActive.value = false
}

function interact() {
  stopWatching()
}

onMounted(() => {
  if (!takePageReveal()) return
  if (!host.value || prefersReducedMotion()) return
  stepMs = durationToken('quick') * 0.4
  durationMs = durationToken('standard')
  pageRevealActive.value = true
  watching = true
  // A route change before or during the entrance means this page is no longer
  // the first: clear what is left and never tag the next page.
  stopRoute = watch(
    () => route.path,
    () => close(),
  )
  observer = new MutationObserver(() => scan())
  observer.observe(host.value, { childList: true, subtree: true })
  const options: AddEventListenerOptions = { capture: true, passive: true }
  document.addEventListener('pointerdown', interact, options)
  document.addEventListener('keydown', interact, options)
  document.addEventListener('wheel', interact, options)
  stopInteraction = () => {
    document.removeEventListener('pointerdown', interact, options)
    document.removeEventListener('keydown', interact, options)
    document.removeEventListener('wheel', interact, options)
  }
  scan()
})

onBeforeUnmount(() => close())
</script>

<template>
  <div
    ref="host"
    class="page-reveal"
    data-page-reveal
  >
    <slot />
  </div>
</template>

<style scoped>
.page-reveal {
  display: contents;
}
</style>
