import { ref, watch } from 'vue'

/**
 * Whether something has opened at least once this session, for a component
 * mounted lazily on its first open (layouts/tabs.vue): the flag turns true the
 * first time `open` is truthy and stays true, so the mounted sheet keeps its
 * closed state and can rise and slide away like one that was there from boot.
 */
export function useMountedOnce(open: () => unknown) {
  const mounted = ref(false)
  watch(
    open,
    (value) => {
      if (value) mounted.value = true
    },
    { immediate: true },
  )
  return mounted
}
