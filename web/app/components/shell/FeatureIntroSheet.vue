<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { FeatureIntro } from '~/copy/featureIntro'
import { featureIntroKeydown, inertApp } from '~/utils/featureIntroSheet'
import FeatureIntroArt from './FeatureIntroArt.vue'

// A screen-edge "Good to know" introduction (copy/featureIntro.ts): a grabber, the eyebrow, the serif title, the ✕
// and the tips as illustrated rows, and one full-width primary action. Plain data in, no screen's business in here:
// any release defines an intro and mounts this sheet. ×, Escape, a tap on the dimmed backdrop and the action all
// close it and emit `dismiss`; the action also emits `action` for the screen's own destination. The member's seen
// state is the caller's (`useFeatureIntro`).
const props = withDefaults(defineProps<{ intro: FeatureIntro; testid?: string }>(), { testid: 'featureIntro' })
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ dismiss: []; action: [] }>()

const titleId = useId()
const closeLabel = computed(() => props.intro.closeLabel)
const panel = ref<HTMLElement | null>(null)
const title = ref<HTMLElement | null>(null)

let trigger: HTMLElement | null = null
let restoreInert: (() => void) | null = null

function focusTitle() {
  void nextTick(() => title.value?.focus({ preventScroll: true }))
}

function onKeydown(event: KeyboardEvent) {
  featureIntroKeydown(event, close, [panel.value])
}

function activate() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  trigger = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
  restoreInert = inertApp(document)
  window.addEventListener('keydown', onKeydown)
  focusTitle()
}

function deactivate() {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
  restoreInert?.()
  restoreInert = null
  if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  trigger = null
}

function close() {
  if (!open.value) return
  open.value = false
  emit('dismiss')
}

function act() {
  close()
  emit('action')
}

watch(
  open,
  (isOpen) => {
    if (typeof window === 'undefined') return
    if (isOpen) activate()
    else deactivate()
  },
  { immediate: true },
)
onMounted(() => {
  if (open.value) focusTitle()
})
onBeforeUnmount(deactivate)
</script>

<template>
  <Teleport to="body">
    <Transition name="feature-intro-scrim">
      <div
        v-if="open"
        class="fixed inset-0 z-40 bg-scrim"
        aria-hidden="true"
        :data-testid="`${testid}.scrim`"
        @click="close"
      />
    </Transition>
    <Transition name="feature-intro-sheet">
      <section
        v-if="open"
        ref="panel"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        class="screen-bottom fixed inset-x-0 z-50 mx-auto flex max-h-[calc(100dvh-var(--spacing-xl))] w-full max-w-(--size-max-content) flex-col overflow-y-auto overscroll-contain rounded-t-sheet border-t-(length:--stroke-hairline) border-hairline-strong bg-surface-sheet shadow-sheet outline-none"
        :data-testid="testid"
      >
        <span
          class="mx-auto mt-sm mb-md h-(--size-grabber-height) w-(--size-grabber) shrink-0 rounded-pill bg-ink-ghost"
          aria-hidden="true"
          :data-testid="`${testid}.grabber`"
        />

        <div class="flex items-start justify-between gap-sm px-ml">
          <div class="min-w-0">
            <p
              class="eyebrow text-accent-ink"
              :data-testid="`${testid}.eyebrow`"
            >
              {{ intro.eyebrow }}
            </p>
            <h2
              :id="titleId"
              ref="title"
              tabindex="-1"
              class="mt-xxs font-serif text-large-title font-medium text-ink wrap-anywhere focus:outline-none"
              :data-testid="`${testid}.title`"
            >
              {{ intro.title }}
            </h2>
          </div>
          <button
            type="button"
            class="flex size-(--size-touch) shrink-0 items-center justify-center rounded-pill border border-hairline-strong bg-surface-sheet text-ink"
            :aria-label="closeLabel"
            :title="closeLabel"
            :data-testid="`${testid}.close`"
            @click="close"
          >
            <UiIcon
              name="close"
              :size="20"
              aria-hidden="true"
            />
          </button>
        </div>

        <ul
          class="mt-md flex flex-col px-ml"
          :data-testid="`${testid}.tips`"
        >
          <li
            v-for="tip in intro.tips"
            :key="tip.id"
            class="flex items-center gap-ms border-t-(length:--stroke-hairline) border-hairline py-ms"
            :data-tip-id="tip.id"
            :data-testid="`${testid}.tip`"
          >
            <span
              class="flex size-xxxl shrink-0 items-center justify-center overflow-hidden rounded-pill border border-hairline bg-surface p-xs"
              aria-hidden="true"
              :data-art="tip.art"
              :data-testid="`${testid}.art`"
            >
              <FeatureIntroArt :art="tip.art" />
            </span>
            <div class="min-w-0">
              <h3
                class="text-body font-semibold text-ink"
                :data-testid="`${testid}.tipTitle`"
              >
                {{ tip.title }}
              </h3>
              <p
                class="mt-xxs text-caption text-ink-muted"
                :data-testid="`${testid}.tipText`"
              >
                {{ tip.text }}
              </p>
            </div>
          </li>
        </ul>

        <div class="mt-md shrink-0 px-ml pb-[max(var(--spacing-lg),var(--safe-area-bottom))]">
          <UiButton
            block
            size="lg"
            :data-testid="`${testid}.action`"
            @click="act"
          >
            {{ intro.dismissLabel }}
          </UiButton>
        </div>
      </section>
    </Transition>
  </Teleport>
</template>

<style scoped>
.feature-intro-sheet-enter-active {
  transition: transform var(--duration-sheet) var(--ease-sheet);
}
.feature-intro-sheet-leave-active {
  transition: transform var(--duration-sheet-exit) var(--ease-exit);
}
.feature-intro-sheet-enter-from,
.feature-intro-sheet-leave-to {
  transform: translateY(100%);
}
.feature-intro-scrim-enter-active {
  transition: opacity var(--duration-sheet) var(--ease-standard);
}
.feature-intro-scrim-leave-active {
  transition: opacity var(--duration-sheet-exit) var(--ease-exit);
}
.feature-intro-scrim-enter-from,
.feature-intro-scrim-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .feature-intro-sheet-enter-active,
  .feature-intro-sheet-leave-active,
  .feature-intro-scrim-enter-active,
  .feature-intro-scrim-leave-active {
    transition: none;
  }
  .feature-intro-sheet-enter-from,
  .feature-intro-sheet-leave-to {
    transform: none;
  }
}
</style>
