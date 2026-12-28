import { computed, nextTick, onMounted, ref } from 'vue'

/**
 * The open model of a sheet mounted lazily on its first open (layouts/tabs.vue).
 * The sheet component is mounted because its store already holds the open
 * state, so its first render is held closed; one tick after mount the computed
 * model turns open, and UiSheet sees a fresh open (its rise, modal layer and
 * key listener all run from a properly mounted closed state). A later close
 * calls `close`, and reopening does not wait again.
 */
export function useOpenOnMount(requested: () => boolean, close: () => void) {
  const mounted = ref(false)
  onMounted(async () => {
    await nextTick()
    mounted.value = true
  })
  return computed({
    get: () => mounted.value && requested(),
    set: (value) => {
      if (!value) close()
    },
  })
}
