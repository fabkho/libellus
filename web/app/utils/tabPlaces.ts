/**
 * Each tab keeps its place, as on iOS: Home and Library remember how far down
 * they were when the member left them, and going back to the tab lands there
 * again — from the tab bar, the search palette's tabs or a link. Every page of
 * the signed-in shell keeps its place the same way, so Back from a subpage
 * (the Profile's People, a member's page) lands where she left that page too:
 * what she left by pushing a page on top of it, the browser never saved, the
 * app remembers instead. Back and forward still use the place the browser
 * saved for that history entry when it has one, and a page entered from
 * outside the signed-in shell (the way in after a sign-out) starts at the
 * top. On a Back to a page that is not a tab root, the app's own remembered
 * place wins over the browser's save: a page that re-renders between the tap
 * and the push (a row appearing above, on a slow device) can leave the
 * browser's push-time save shrunk, and the member would land well above where
 * she left the page. Written when a navigation leaves a page of the shell
 * (ShellTabBar's router hook, while the old page is still in the document; the
 * router's scroll behaviour runs too late to read its scroll), read by the router's
 * scroll behaviour (app/router.options.ts). Framework-free, so the rule is
 * tested on its own (tests/tab-places.test.ts).
 */

/**
 * The tab pages: the places with a tab in the tab bar. `/friends` is one only while the Friends tab is on
 * (Profile → Friends tab, utils/friendsTab.ts); off, it is a pushed screen (`pushed` in the page's meta,
 * set by middleware/friends-tab.global.ts), and a pushed page opens at the top and is not remembered.
 */
export const TAB_ROOTS: readonly string[] = ['/', '/library', '/friends']

export const isTabRoot = (path: string, pushed = false) => !pushed && TAB_ROOTS.includes(path.length > 1 ? path.replace(/\/+$/, '') : path)

export interface ScrollPlace {
  left: number
  top: number
}

export interface Arrival {
  /** The path being entered. */
  to: string
  /** The page being entered is a pushed screen, though its path is a tab's (the Friends feed with its tab off). */
  pushed?: boolean
  /** The page being left is in the signed-in shell (the tabs layout). */
  fromShell: boolean
  /** What the browser saved for this history entry: only on back and forward. */
  saved: ScrollPlace | null
  /**
   * The arrival is a pop (Back, or Forward into an entry the browser saved nothing for): it lands
   * where she left the page, whatever page it is. A push (and a Forward onto an entry the browser
   * saved nothing for, which the router cannot tell a push from) opens pushed screens at the top,
   * as the tabs' places did.
   */
  pop?: boolean
}

export function createTabPlaces() {
  const places = new Map<string, number>()
  return {
    /**
     * A navigation leaves `path` scrolled to `top`: the page remembers it, whatever page it is —
     * except a tab root entered as a pushed screen (the Friends feed with its tab off), which has
     * no place of its own: its leave leaves the tab's place alone, and it opens at the top.
     */
    leave(path: string, top: number, pushed = false) {
      // A tab root under its pushed face (`isTabRoot` says no with `pushed`): the bare check.
      if (pushed && isTabRoot(path)) return
      places.set(path, Math.max(0, top))
    },
    /** Where the page being entered opens. */
    arrive({ to, fromShell, saved, pushed = false, pop = false }: Arrival): ScrollPlace {
      if (!fromShell) places.clear()
      if (pop && !(pushed && isTabRoot(to))) {
        // A Back to a page that is not a tab root: the app's own remembered place first — the
        // browser's push-time save can be shrunk when the page re-rendered between the tap and
        // the push (a row appearing above, on a slow device) — then the browser's, then the top.
        if (!isTabRoot(to)) {
          const remembered = places.get(to)
          if (remembered !== undefined) return { left: 0, top: remembered }
        }
      }
      if (saved) return saved
      return { left: 0, top: isTabRoot(to, pushed) ? (places.get(to) ?? 0) : 0 }
    },
  }
}

/** The app's one memory of the tabs' places. */
export const tabPlaces = createTabPlaces()

// ------------------------------------------------------------ landing there

/** How long a place waits for its page to grow tall enough before it lands as far down as it can. */
export const PLACE_PATIENCE = 2000

/** What `untilReachable` needs of the page; the router hands it the document's (app/router.options.ts). */
export interface PageWatch {
  /** How far down the page can be scrolled right now. */
  maxTop(): number
  /** Calls `changed` whenever the page's size may have changed; returns the undo. */
  onResize(changed: () => void): () => void
  /** Calls `took` when the member scrolls, taps or types herself; returns the undo. */
  onMember(took: () => void): () => void
}

/** How a wait for a place ended. */
export type Reach = 'reachable' | 'member' | 'patience' | 'cancelled'

/**
 * Waits until the page is tall enough to land on `place`. A page that is still
 * rendering its content when the router scrolls (a slow device, a list still
 * coming in) would otherwise clamp the place to its short height, and the
 * member, coming back to a tab, lands at the top instead of where she left it.
 * Ends at once when the place is already in reach, as soon as a change of size
 * brings it in reach, when the member takes over (scrolling, tapping or typing
 * herself: a late jump would pull the page out from under her finger), or after
 * `patience` ms (then the place is applied as far as the page goes). `cancel`
 * ends it early (a newer navigation took over).
 */
export function untilReachable(place: ScrollPlace, page: PageWatch, patience = PLACE_PATIENCE) {
  let end: (reach: Reach) => void = () => {}
  const reached = new Promise<Reach>((resolve) => {
    if (place.top <= page.maxTop()) return resolve('reachable')
    const stops: (() => void)[] = []
    let done = false
    end = (reach) => {
      if (done) return
      done = true
      for (const stop of stops) stop()
      resolve(reach)
    }
    // A watch that answers at once has already ended the wait: its undo runs straight away.
    const keep = (stop: () => void) => (done ? stop() : stops.push(stop))
    const timer = setTimeout(() => end('patience'), patience)
    keep(() => clearTimeout(timer))
    keep(page.onMember(() => end('member')))
    keep(page.onResize(() => place.top <= page.maxTop() && end('reachable')))
  })
  return { reached, cancel: () => end('cancelled') }
}

// ---------------------------------------------------------- keeping it there

/** How long a page that has landed on its place holds it against content that comes in after (ms). */
export const KEEP_PATIENCE = 1500

/** How far a page may stand from its place before `keepPlace` puts it back (px): a sub-pixel scroll is not a loss. */
export const KEEP_TOLERANCE = 2

/** What `keepPlace` needs of the page: `untilReachable`'s, and where the page is now and a way to put it back. */
export interface HeldPage extends PageWatch {
  /** How far down the page is scrolled now. */
  top(): number
  /** Scrolls the page to `top` at once. */
  scrollTo(top: number): void
}

/**
 * A page that has landed on its place keeps it for a moment. Rows that come in after it landed (Home's
 * sections arrive once their data does) can make the document shorter for a frame before it is taller again,
 * and a document that is shorter than the place clamps the scroll to its end: the member, coming back
 * from a Book, then finds the page at the top, or well above where she left it, with the rows in place
 * again. Whenever the page's size changes and it stands above its place (more than `KEEP_TOLERANCE`) while the
 * place is within reach again, the page is put back. Only upwards, for the clamp: a page pushed down by
 * rows that came in above it (the browser's own scroll anchoring) is not pulled back. Ends when the member
 * scrolls, taps or types herself, after `patience`, or at `cancel` (a newer navigation took over).
 */
export function keepPlace(place: ScrollPlace, page: HeldPage, patience = KEEP_PATIENCE) {
  const stops: (() => void)[] = []
  let done = false
  const end = () => {
    if (done) return
    done = true
    for (const stop of stops) stop()
  }
  const check = () => {
    if (done) return
    if (place.top <= page.maxTop() && page.top() < place.top - KEEP_TOLERANCE) page.scrollTo(place.top)
  }
  const timer = setTimeout(end, patience)
  stops.push(() => clearTimeout(timer))
  stops.push(page.onMember(end))
  stops.push(page.onResize(check))
  return end
}
