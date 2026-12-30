<script setup lang="ts">
// Import status pill above tab bar on every other screen (`edge`, like LinkNote): shows server import job ("Looking up books · 120 of 340", "Waiting in line · 2 ahead", "Finding covers …", "Adding books …", "Import done · 12 books added", "Import stopped · try again") with progress bar.
// Job state live over Realtime (stores/import.ts): survives closing the app and returns on reopen; tap opens import page; Done clears after a few seconds or × for good; hidden on import page and while search has the bar's place.
// AT: one polite status naming phase only (never counts); pill is a link whose name is what it shows. Reduce Motion: appears/goes without movement, bar does not slide.
import { useImportStore } from '~/stores/import'
import { ambientFraction, type ImportAmbient } from '~/utils/importProgress'
import { withoutSlash } from '~/utils/signedOutRoute'

/** How long "Import done" stays when nobody touches it. */
const DONE_MS = 12_000

const { t } = useI18n()
const route = useRoute()
const store = useImportStore()
const chrome = useSearchChrome()
const words = useImportWords()

const onImportPage = computed(() => withoutSlash(route.path) === '/import')
const ambient = computed(() => store.ambient)

// "Done" goes by itself after a while: seen, unless she is reading it on the import page.
const dismissed = ref(false)
let dismissTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => ambient.value?.kind,
  (kind) => {
    if (dismissTimer) clearTimeout(dismissTimer)
    dismissTimer = null
    dismissed.value = false
    if (kind === 'done')
      dismissTimer = setTimeout(() => {
        dismissed.value = true
        if (!onImportPage.value) store.acknowledge()
      }, DONE_MS)
  },
  { immediate: true },
)
onUnmounted(() => dismissTimer && clearTimeout(dismissTimer))

const shown = computed(() => Boolean(ambient.value) && !onImportPage.value && chrome.value === 'tabs' && !(ambient.value?.kind === 'done' && dismissed.value))
// Kept while it fades away.
const last = shallowRef<ImportAmbient | null>(null)
watch(ambient, (now) => now && (last.value = now), { immediate: true })

const over = computed(() => last.value?.kind === 'done' || last.value?.kind === 'failed')
const label = computed(() => (last.value ? words(last.value) : ''))
const fraction = computed(() => (last.value ? ambientFraction(last.value) : null))
// Said once per phase: the kind, not the counts.
const said = computed(() => (shown.value && ambient.value ? t(`import.ambient.say.${ambient.value.kind}`) : ''))
</script>

<template>
  <div class="place pointer-events-none fixed inset-x-ms z-30 mx-auto flex max-w-(--size-max-content) justify-center">
    <span
      class="sr-only"
      role="status"
      data-testid="shell.import.say"
    >{{ said }}</span>
    <Transition name="note">
      <div
        v-if="shown && last"
        class="pointer-events-auto relative flex min-h-(--size-button) max-w-full items-center overflow-hidden rounded-pill bg-surface-raised text-subhead shadow-raised edge"
        :data-kind="last.kind"
        data-testid="shell.import"
      >
        <NuxtLink
          to="/import"
          class="flex min-h-(--size-button) min-w-0 items-center gap-sm py-xs pr-md pl-md"
          data-testid="shell.import.open"
        >
          <UiIcon
            :name="last.kind === 'done' ? 'check' : 'import'"
            :size="15"
            class="shrink-0 text-ink-faint"
          />
          <span
            class="min-w-0 text-ink tabular-nums"
            :class="over ? 'text-pretty py-xxs leading-snug' : 'truncate'"
            data-testid="shell.import.label"
          >{{ label }}</span>
        </NuxtLink>
        <button
          v-if="over"
          type="button"
          class="-ml-xs flex size-(--size-touch) shrink-0 items-center justify-center text-ink-faint"
          :aria-label="t('import.ambient.dismiss')"
          data-testid="shell.import.dismiss"
          @click="store.acknowledge()"
        >
          <UiIcon
            name="close"
            :size="14"
          />
        </button>
        <span
          v-if="fraction !== null"
          class="track absolute inset-x-0 bottom-0 bg-fill-strong"
          aria-hidden="true"
        >
          <span
            class="fill block h-full bg-accent"
            :style="{ transform: `scaleX(${fraction})` }"
          />
        </span>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* Above the tab bar, where it floats (or would). */
.place {
  bottom: calc(var(--float-bottom) + var(--size-tab-bar) + var(--spacing-sm) - var(--viewport-pan, 0px));
}

.track {
  height: var(--stroke-focus);
}

.fill {
  transform-origin: left center;
  transition: transform var(--duration-standard) var(--ease-standard);
}

.note-enter-active {
  transition:
    opacity var(--duration-standard) var(--ease-standard),
    translate var(--duration-standard) var(--ease-standard);
}
.note-leave-active {
  transition: opacity var(--duration-exit) var(--ease-exit);
}
.note-enter-from {
  opacity: 0;
  translate: 0 var(--spacing-sm);
}
.note-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .fill,
  .note-enter-active,
  .note-leave-active {
    transition: none;
  }
}
</style>
