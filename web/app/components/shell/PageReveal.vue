<script setup lang="ts">
// The signed-in pages enter once, quietly, on a fresh document load: every
// top-level block of the first page's content fades in and rises the last `xs`
// over `standard` on the `standard` curve, a half `instant` behind the block
// before it, capped at six steps (docs/MOTION.md, Page entrance).
//
// The page component is the slot: one wrapper (display: contents, so it lays
// nothing out) carries `data-moving` while the entrance runs, so the flows that
// wait for nothing moving (`untilStill`) and an accessibility scan never read
// the page half way. The blocks are the page root wrapper's direct element
// children, or the roots themselves for a fragment page. Fixed/sticky/absolute
// blocks and known overlays/portals are skipped, as is a page whose own root is
// a fixed screen (an immersive shelf or thread, whose own arrival is untouched).
// An open UiReveal wrapper is a normal top-level block (its root is open and
// not moving on a normal first render); an already arriving widget is skipped.
//
// A page whose content waits for its data (Home while the Library loads, the
// Library on a device that has not seen it) is watched for its first content
// once: the entrance runs when it appears and never for sections that come
// later. It is not re-run on a tab switch or a push; the document spends the
// one shot on its first tabs-layout page. Reduce Motion skips it entirely.
import { durationToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { revealStep, takePageReveal } from '~/utils/pageReveal'

const route = useRoute()
const host = ref<HTMLElement | null>(null)

let done = false
let startPath = ''
let blocks: HTMLElement[] = []
let observer: MutationObserver | undefined
let timeout: ReturnType<typeof setTimeout> | undefined
let stopRoute: (() => void) | undefined
const pending = new Set<HTMLElement>()

function isRevealable(el: HTMLElement): boolean {
  // Known overlays, portals and skip zones: the fixed top bar's spacer wrapper
  // (its child is fixed), an ambient light, a screen-reader-only line, an
  // already arriving widget, a dialog or an aria-hidden layer. An open UiReveal
  // wrapper is a normal top-level block; a collapsed one is not in the DOM.
  if (el.matches('.bar-top, .ambient, .sr-only, .arrive, [data-top-bar], [role="dialog"], [aria-hidden="true"]')) return false
  if (el.hasAttribute('data-moving')) return false
  if (el.querySelector('[data-top-bar]')) return false
  const style = getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  if (style.position === 'fixed' || style.position === 'sticky' || style.position === 'absolute') return false
  // Already animating on its own (arrive, wave, a page's own fade): leave it be.
  if (style.animationName && style.animationName !== 'none') return false
  return true
}

/**
 * The first page's blocks, or null when the page is a fixed/immersive screen
 * the entrance leaves alone. An empty list means the page's content has not
 * arrived yet (the observer waits for it once).
 */
function selectBlocks(hostEl: HTMLElement): HTMLElement[] | null {
  const roots = Array.from(hostEl.children).filter((node): node is HTMLElement => node instanceof HTMLElement)
  if (!roots.length) return []
  if (roots.length === 1) {
    const root = roots[0]!
    const position = getComputedStyle(root).position
    if (position === 'fixed' || position === 'sticky' || position === 'absolute') return null
    const children = Array.from(root.children).filter((node): node is HTMLElement => node instanceof HTMLElement)
    if (children.length) return children.filter(isRevealable)
    // A single leaf root with text of its own is the page's whole content; an
    // empty root wrapper (Home/Library before the Library loads) waits.
    return root.textContent?.trim() && isRevealable(root) ? [root] : []
  }
  // A multiple-root/fragment page: its roots are the blocks.
  return roots.filter(isRevealable)
}

function onAnimationEnd(event: AnimationEvent) {
  const el = event.currentTarget as HTMLElement | null
  if (!el || event.target !== el || event.animationName !== 'page-reveal') return
  pending.delete(el)
  if (!pending.size) finish()
}

function clearBlocks() {
  for (const el of blocks) {
    el.removeEventListener('animationend', onAnimationEnd)
    el.classList.remove('page-reveal-block')
    el.style.removeProperty('--page-reveal-index')
  }
  blocks = []
  pending.clear()
}

function finish() {
  if (done) return
  done = true
  observer?.disconnect()
  observer = undefined
  if (timeout) {
    clearTimeout(timeout)
    timeout = undefined
  }
  stopRoute?.()
  stopRoute = undefined
  clearBlocks()
  host.value?.removeAttribute('data-moving')
}

function start(list: HTMLElement[]) {
  observer?.disconnect()
  observer = undefined
  blocks = list
  const step = durationToken('instant') * 0.5
  const duration = durationToken('standard')
  const maxDelay = revealStep(list.length - 1) * step

  host.value?.setAttribute('data-moving', '')
  list.forEach((el, index) => {
    pending.add(el)
    el.style.setProperty('--page-reveal-index', String(revealStep(index)))
    el.addEventListener('animationend', onAnimationEnd)
    el.classList.add('page-reveal-block')
  })
  // A frame or so past the last animation's end, so the class never cuts it
  // short; `animationend` normally finishes it first. Only the cleanup timer,
  // not a motion value.
  timeout = setTimeout(finish, maxDelay + duration + 50)
}

function tryReveal() {
  if (done || !host.value) return
  if (route.path !== startPath) {
    finish()
    return
  }
  const found = selectBlocks(host.value)
  if (found === null) {
    finish()
    return
  }
  if (!found.length) return
  start(found)
}

onMounted(() => {
  if (!takePageReveal()) return
  if (!host.value || prefersReducedMotion()) return
  startPath = route.path
  // A route change before or during the entrance means this page is no longer
  // the first: clear what is left and never tag the next page.
  stopRoute = watch(
    () => route.path,
    () => finish(),
  )
  observer = new MutationObserver(() => tryReveal())
  observer.observe(host.value, { childList: true, subtree: true })
  tryReveal()
})

onBeforeUnmount(() => finish())
</script>

<template>
  <div ref="host" class="page-reveal" data-page-reveal>
    <slot />
  </div>
</template>

<style scoped>
.page-reveal {
  display: contents;
}
</style>
