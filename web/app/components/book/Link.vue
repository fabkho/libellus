<script setup lang="ts">
// A Book link inside the signed-in shell (docs/plans/book-detail-sheet-implementation.md, N1 host): wraps the base PressLink for an internal Book anchor. An eligible Book (valid key, no or supported `?with=`, rollout for this member, phone width, not already on a standalone Book page) opens the shell's Book detail sheet via the controller (`take`, `preload` warms the lazy sheet); everything else keeps ordinary navigation (real href, route preload, modified/middle clicks, target/download and `[data-press-to]` author links).
// Caller handlers (`@press` data prefetch, seedCover) pass through unchanged; the page cover flight is armed only on a fallback that really navigates, never on a handled sheet activation.
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
type PressTarget = RouteLocationRaw
type PressTake = (to: PressTarget, link: HTMLElement) => boolean
type PressPreload = (to: PressTarget, link: HTMLElement) => boolean
import { useBookDetail } from '~/composables/useBookDetail'
import { injectBookPagerSource } from '~/composables/useBookPagerSource'
import { flightOf } from '~/composables/useBookFlight'
import { parseBookTarget, type BookOpenOrigin } from '~/utils/bookSheet'
import { captureBookSheetTrigger } from '~/utils/bookSheetTrigger'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    /** The Book address (router location); the real anchor href is resolved by PressLink. */
    to: RouteLocationRaw
    /** Which origin created the request (standard 2D tap; profile/member rows are later tasks). */
    origin?: BookOpenOrigin
    /** Preserve the page cover flight on ordinary (non-sheet) navigation; off never arms it. */
    flight?: boolean
  }>(),
  { origin: 'standard', flight: true },
)
const emit = defineEmits<{
  /** Pointer-down of the main link, unchanged (the caller's data prefetch still runs on a handled sheet press). */
  press: [link: HTMLElement]
  /** Just before an ordinary navigation; never emitted for a handled sheet activation. */
  navigate: [link: HTMLElement]
}>()
defineSlots<{ default?: () => unknown }>()

const controller = useBookDetail()
const pagerSource = injectBookPagerSource()
const router = useRouter()
const path = computed(() => router.resolve(props.to).path)
/** The Book page key of this link, for cover-origin target identity. */
const coverKey = computed(() => {
  const target = parseBookTarget(path.value)
  return target.kind === 'sheet' ? target.key : undefined
})

/** Whether the shell takes this destination into the sheet right now. */
const handled = () => controller?.canOpen(props.to) ?? false

const take: PressTake = (to: PressTarget, link: HTMLElement) => {
  if (!controller) return false
  if (controller.canOpen(to)) captureBookSheetTrigger(link, pagerSource)
  return controller.take(to, { origin: props.origin, trigger: link })
}

const preload: PressPreload = (to: PressTarget) => {
  if (!controller) return false
  return controller.preload(to)
}

function onPress(link: HTMLElement) {
  emit('press', link)
  // A handled sheet press must not prepare the page cover flight (only ordinary page navigation does).
  if (!props.flight || handled()) return
  flightOf(path.value).press?.(link)
}

function onNavigate(link: HTMLElement) {
  emit('navigate', link)
  if (!props.flight || handled()) return
  flightOf(path.value).navigate?.(link)
}
</script>

<template>
  <UiPressLink
    v-bind="$attrs"
    :data-book-cover-key="coverKey"
    :to="to"
    :take="take"
    :preload="preload"
    @press="onPress"
    @navigate="onNavigate"
  >
    <slot />
  </UiPressLink>
</template>
