// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, reactive, ref } from 'vue'
import { highlightTargetOf, ROW_HIGHLIGHT_MS, rowHighlightLocation, rowHighlightSelector, withoutRowHighlightQuery } from '@/utils/rowHighlight'
import { useRowHighlight } from '~/composables/useRowHighlight'

/**
 * Landing on a Settings row with a short highlight (utils/rowHighlight.ts, composables/useRowHighlight.ts): the
 * address helpers, and the composable that scrolls the named row to the centre, flashes it for 2.5 s, clears its
 * `?highlight=` parameter at once so a refresh does not replay it, and ignores everything else.
 */

const state = vi.hoisted(() => ({ route: null as unknown, router: null as unknown }))
vi.mock('vue-router', () => ({
  useRoute: () => state.route,
  useRouter: () => state.router,
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('row highlight address helpers', () => {
  it('builds the Settings address with the row’s test id and removes only its own query parameter', () => {
    expect(rowHighlightLocation('/profile/settings', 'profile.readingGoal')).toEqual({
      path: '/profile/settings',
      query: { highlight: 'profile.readingGoal' },
    })
    expect(withoutRowHighlightQuery({ highlight: 'profile.readingGoal', lang: 'de' })).toEqual({ lang: 'de' })
    expect(withoutRowHighlightQuery({ lang: 'de' })).toEqual({ lang: 'de' })
    expect(highlightTargetOf({ highlight: 'profile.readingGoal' })).toBe('profile.readingGoal')
    expect(highlightTargetOf({ highlight: ['profile.readingGoal'] })).toBeNull()
    expect(highlightTargetOf({ highlight: '' })).toBeNull()
    expect(highlightTargetOf({})).toBeNull()
    expect(rowHighlightSelector('profile.readingGoal')).toBe('[data-testid="profile.readingGoal"]')
  })
})

function mountHighlight(query: Record<string, unknown>, reducedMotion = false) {
  const route = reactive({ path: '/profile/settings', hash: '', query: { ...query } })
  const replace = vi.fn(async (to: { path: string; query: Record<string, unknown>; hash: string }) => {
    route.path = to.path
    route.query = { ...to.query }
    route.hash = to.hash
  })
  state.route = route
  state.router = { replace }
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reducedMotion, addEventListener: vi.fn(), removeEventListener: vi.fn() })))

  const scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView

  const active = ref(false)
  const App = defineComponent({
    setup() {
      const { active: highlighted } = useRowHighlight('profile.readingGoal')
      active.value = highlighted.value
      return () =>
        h(
          'div',
          {
            'data-testid': 'profile.readingGoal',
            'data-highlighted': highlighted.value ? 'true' : undefined,
          },
          'Daily reading goal',
        )
    },
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(App)
  app.mount(host)
  return { route, replace, scrollIntoView, app, host }
}

async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await Promise.resolve()
  await vi.advanceTimersByTimeAsync(0)
}

describe('useRowHighlight', () => {
  it('highlights the named row, scrolls it to the centre, clears the parameter at once and ends after 2.5 s', async () => {
    vi.useFakeTimers()
    const mounted = mountHighlight({ highlight: 'profile.readingGoal' }, false)
    await settle()

    expect(mounted.replace).toHaveBeenCalledWith({ path: '/profile/settings', query: {}, hash: '' })
    expect(mounted.route.query).toEqual({})
    expect(mounted.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    expect(mounted.host.querySelector('[data-testid="profile.readingGoal"]')?.getAttribute('data-highlighted')).toBe('true')

    await vi.advanceTimersByTimeAsync(ROW_HIGHLIGHT_MS - 1)
    await settle()
    expect(mounted.host.querySelector('[data-testid="profile.readingGoal"]')?.getAttribute('data-highlighted')).toBe('true')

    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(mounted.host.querySelector('[data-testid="profile.readingGoal"]')?.getAttribute('data-highlighted')).toBeNull()
    mounted.app.unmount()
  })

  it('scrolls instantly under Reduce Motion (the highlight itself still shows and ends)', async () => {
    vi.useFakeTimers()
    const mounted = mountHighlight({ highlight: 'profile.readingGoal' }, true)
    await settle()

    expect(mounted.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' })
    expect(mounted.host.querySelector('[data-testid="profile.readingGoal"]')?.getAttribute('data-highlighted')).toBe('true')

    await vi.advanceTimersByTimeAsync(ROW_HIGHLIGHT_MS)
    await settle()
    expect(mounted.host.querySelector('[data-testid="profile.readingGoal"]')?.getAttribute('data-highlighted')).toBeNull()
    mounted.app.unmount()
  })

  it('leaves normal Settings visits and other highlight targets alone', async () => {
    vi.useFakeTimers()
    for (const query of [{}, { highlight: 'profile.somethingElse' }] as const) {
      const mounted = mountHighlight(query, false)
      await settle()
      expect(mounted.replace).not.toHaveBeenCalled()
      expect(mounted.scrollIntoView).not.toHaveBeenCalled()
      expect(mounted.host.querySelector('[data-testid="profile.readingGoal"]')?.getAttribute('data-highlighted')).toBeNull()
      mounted.app.unmount()
    }
  })
})
