<script setup lang="ts">
// Section below the Book page fold: one IntersectionObserver (`rootMargin`, document or nearest
// `[data-sheet-body]`) sets `near`, then data loads; nothing reserved or shown without `show` (no empty
// heading or error, UiReveal on show). Heading is h2.eyebrow, content slot px-ml; one observer per section.
defineProps<{
  /** Whether there is something to show: opens the section, closes it again when it goes. */
  show: boolean
  /** The eyebrow heading. */
  title: string
  /** The region's test id; its heading is `<testid>Title`. */
  testid: string
}>()
const near = defineModel<boolean>('near', { default: false })

/** How far ahead of the viewport a section starts: about a screen of scrolling. */
const MARGIN = '600px 0px'

const root = useTemplateRef<HTMLElement>('root')
const headingId = useId()

onMounted(() => {
  if (near.value) return
  if (typeof IntersectionObserver === 'undefined' || !root.value) {
    near.value = true
    return
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      near.value = true
      observer.disconnect()
    },
    // On a standalone page the nearest sheet body is none: the viewport, as
    // before. A sheet body scrolls itself, and the nearer root keeps the same
    // one-screen margin there.
    { root: root.value.closest<HTMLElement>('[data-sheet-body]'), rootMargin: MARGIN },
  )
  observer.observe(root.value)
  onBeforeUnmount(() => observer.disconnect())
})
</script>

<template>
  <div
    ref="root"
    class="relative"
  >
    <UiReveal :show="show">
      <section
        class="px-ml pt-xl"
        :aria-labelledby="headingId"
        :data-testid="testid"
      >
        <h2
          :id="headingId"
          class="eyebrow mb-ms"
          :data-testid="`${testid}Title`"
        >
          {{ title }}
        </h2>
        <slot />
      </section>
    </UiReveal>
  </div>
</template>
