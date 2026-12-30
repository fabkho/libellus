<script setup lang="ts">
// A Book link inside the signed-in shell (docs/plans/book-detail-sheet-implementation.md,
// N1 host; Activation and scope). Wraps the base PressLink for an internal Book
// anchor: an eligible Book (valid key, no or supported `?with=`, rollout for
// this member, phone width, not already on a standalone Book page) opens the
// shell's Book detail sheet through the controller (`take`, `preload` warms the
// lazy sheet instead of the page); everything else keeps ordinary navigation
// (real href, route preload, modified/middle clicks, target/download and
// `[data-press-to]` author links). Caller handlers (`@press` data prefetch,
// seedCover, etc.) are forwarded unchanged. The page cover flight is armed only
// on a fallback that really navigates to the page; a handled sheet activation
// never prepares or launches it.
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
type PressTarget = RouteLocationRaw
type PressTake = (to: PressTarget, link: HTMLElement) => boolean
type PressPreload = (to: PressTarget, link: HTMLElement) => boolean
import { useBookDetail } from '~/composables/useBookDetail'
import { flightOf } from '~/composables/useBookFlight'
import type { BookOpenOrigin } from '~/utils/bookSheet'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    /** The Book address (router location); the real anchor href is resolved by PressLink. */
    to: RouteLocationRaw
    /** Which origin created the request (standard 2D tap; profile/member rows are later tasks). */
    origin?: BookOpenOrigin
    /** Preserve the page cover flight on ordinary (non-sheet) navigation; off never arms it. */
    flight?: boolean
    /** Dev comparison: Search's inline preview stays a sheet even in Astra page mode. */
    sheet?: boolean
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
const router = useRouter()
const path = computed(() => router.resolve(props.to).path)

/** Whether the shell takes this destination into the sheet right now. */
const handled = () => controller?.canOpen(props.to, { forceSheet: props.sheet }) ?? false

const take: PressTake = (to: PressTarget, link: HTMLElement) => {
  if (!controller) return false
  return controller.take(to, { origin: props.origin, trigger: link, forceSheet: props.sheet })
}

const preload: PressPreload = (to: PressTarget) => {
  if (!controller) return false
  return controller.preload(to, { forceSheet: props.sheet })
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
  <UiPressLink v-bind="$attrs" :to="to" :take="take" :preload="preload" @press="onPress" @navigate="onNavigate">
    <slot />
  </UiPressLink>
</template>
