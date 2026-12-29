import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  SHELF_DRAG_THRESHOLD_PX,
  SHELF_FLIP_SETTLE_MS,
  SHELF_FLIP_VELOCITY_DEG_PER_MS,
  SHELF_TILT_MAX_DEG,
  SHELF_TURN_MAX_DEG,
  SHELF_VELOCITY_WINDOW_MS,
  clampShelfTilt,
  clampShelfTurn,
  createShelfFlipState,
  shelfFaceOfTurn,
  shelfFaceTurn,
  shelfFlipCancel,
  shelfFlipKey,
  shelfFlipMove,
  shelfFlipPress,
  shelfFlipRelease,
  shelfFlipSetReduced,
  shelfFlipSettleEnd,
  shelfFlipShowFace,
  shelfFlipTargetFace,
  shelfFlipToggle,
  shelfVolumeFlipLabelOf,
  shelfVolumeSummaryOf,
  type ShelfFlipPointer,
  type ShelfFlipState,
} from '../app/utils/shelfBookFlight'

/**
 * M1 volume flip behaviour and the DetailVolume component contract: keyboard,
 * touch drag/tilt, clamp, midpoint/flick settle, cancel and cleanup, Reduced
 * Motion/fallback, accessible summary, no WebGL/Three/Regal import and no
 * sheet wiring yet. The component source is read (this repo's component tests
 * assert source contracts; the SFC needs Nuxt auto-imports to mount).
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')
const volume = read('components/book/DetailVolume.vue')
const flight = read('utils/shelfBookFlight.ts')

const p = (x: number, y: number, time?: number, pointerId = 1): ShelfFlipPointer =>
  time === undefined ? { pointerId, x, y } : { pointerId, x, y, time }

function drag(state: ShelfFlipState, from: [number, number], to: [number, number], width = 140, dt = 500): ShelfFlipState {
  let next = shelfFlipPress(state, p(from[0], from[1], 0))
  next = shelfFlipMove(next, p(to[0], to[1], dt), width)
  return next
}

describe('volume flip state machine', () => {
  it('starts resting on front or back and toggles on tap/click', () => {
    const front = createShelfFlipState()
    expect(front).toMatchObject({ face: 'front', turn: 0, tilt: 0, phase: 'idle', reduced: false })
    const back = createShelfFlipState('back')
    expect(back).toMatchObject({ face: 'back', turn: 180, tilt: 0, phase: 'idle' })

    const flipped = shelfFlipToggle(front)
    expect(flipped).toMatchObject({ face: 'back', turn: 180, tilt: 0, phase: 'settling', pointerId: null })
    expect(shelfFlipToggle(flipped)).toMatchObject({ face: 'front', turn: 0, phase: 'settling' })
    // Showing the face already at rest is a no-op.
    expect(shelfFlipShowFace(front, 'front')).toBe(front)
  })

  it('maps keyboard ArrowLeft/ArrowRight to faces and ignores every other key', () => {
    const front = createShelfFlipState()
    const right = shelfFlipKey(front, 'ArrowRight')
    expect(right.handled).toBe(true)
    expect(right.state).toMatchObject({ face: 'back', turn: 180, phase: 'settling' })

    const left = shelfFlipKey(right.state, 'ArrowLeft')
    expect(left.handled).toBe(true)
    expect(left.state).toMatchObject({ face: 'front', turn: 0, phase: 'settling' })

    for (const key of ['Enter', ' ', 'Tab', 'Escape', 'ArrowUp']) {
      const result = shelfFlipKey(right.state, key)
      expect(result.handled, key).toBe(false)
      expect(result.state).toBe(right.state)
    }
    // Showing the face already shown while settling keeps the same pose.
    expect(shelfFlipKey(right.state, 'ArrowRight').state).toMatchObject({ face: 'back', turn: 180, phase: 'settling' })
  })

  it('names the flip control for the face it will show and the live summary for the face shown', () => {
    expect(shelfVolumeFlipLabelOf('front', { showFront: 'Show the front cover', showBack: 'Show the back cover' })).toBe('Show the back cover')
    expect(shelfVolumeFlipLabelOf('back', { showFront: 'Show the front cover', showBack: 'Show the back cover' })).toBe('Show the front cover')
    expect(shelfVolumeSummaryOf('front', { front: 'Front cover', back: 'Back cover of A Book.' })).toBe('Front cover')
    expect(shelfVolumeSummaryOf('back', { front: 'Front cover', back: 'Back cover of A Book.' })).toBe('Back cover of A Book.')
  })

  it('keeps a tap under the drag threshold a tap, and turns past the threshold with horizontal drag', () => {
    expect(SHELF_DRAG_THRESHOLD_PX).toBe(6)
    const front = createShelfFlipState()
    const pressed = shelfFlipPress(front, p(200, 400, 0))
    expect(pressed).toMatchObject({ phase: 'dragging', pointerId: 1, moved: false, startX: 200, startY: 400 })
    // Below the 6 px threshold: no turn yet, and release leaves a tap to the click.
    const stillTap = shelfFlipMove(pressed, p(203, 402, 16), 140)
    expect(stillTap).toBe(pressed)
    const released = shelfFlipRelease(stillTap, p(203, 402, 20))
    expect(released).toMatchObject({ outcome: 'stay', moved: false })
    expect(released.state).toMatchObject({ face: 'front', turn: 0, phase: 'idle' })

    // A left drag turns front -> back; 70 px of a 140 px cover is the 90° midpoint.
    const half = drag(front, [200, 400], [130, 400], 140, 16)
    expect(half.moved).toBe(true)
    expect(half.turn).toBeCloseTo(90, 6)
    // Right drag from front clamps at 0°; left drag past width clamps at 180°.
    expect(drag(front, [200, 400], [320, 400]).turn).toBe(0)
    expect(drag(front, [200, 400], [-400, 400]).turn).toBe(180)
    // Vertical drag tilts, clamped to ±8°.
    const tilted = drag(front, [200, 400], [200, 460], 140)
    expect(tilted.turn).toBe(0)
    expect(tilted.tilt).toBeCloseTo(-8, 6)
    expect(drag(front, [200, 400], [200, 300], 140).tilt).toBeCloseTo(8, 6)
    expect(clampShelfTilt(SHELF_TILT_MAX_DEG + 1)).toBe(SHELF_TILT_MAX_DEG)
    expect(clampShelfTurn(SHELF_TURN_MAX_DEG + 1)).toBe(SHELF_TURN_MAX_DEG)
  })

  it('settles to the face at or past the midpoint, or back to the committed face below it', () => {
    const front = createShelfFlipState()
    const short = shelfFlipRelease(drag(front, [200, 400], [160, 400]), p(160, 400)) // 40/140 -> 51.4°
    expect(short).toMatchObject({ outcome: 'stay', moved: true })
    expect(short.state).toMatchObject({ face: 'front', turn: 0, tilt: 0, phase: 'settling', pointerId: null })

    const past = shelfFlipRelease(drag(front, [200, 400], [120, 400]), p(120, 400))
    expect(past).toMatchObject({ outcome: 'flip', moved: true })
    expect(past.state).toMatchObject({ face: 'back', turn: 180, tilt: 0, phase: 'settling', pointerId: null })

    // At exactly 90° the midpoint face wins.
    expect(shelfFaceOfTurn(90)).toBe('back')
    expect(shelfFlipTargetFace(90, 0)).toBe('back')
    expect(shelfFlipTargetFace(89.9, 0)).toBe('front')
    expect(shelfFaceTurn('front')).toBe(0)
    expect(shelfFaceTurn('back')).toBe(180)

    // Dragging back from the back face: right past the midpoint returns to front.
    const back = createShelfFlipState('back')
    const backPast = shelfFlipRelease(drag(back, [200, 400], [280, 400]), p(280, 400))
    expect(backPast.state).toMatchObject({ face: 'front', turn: 0, phase: 'settling' })
    const backShort = shelfFlipRelease(drag(back, [200, 400], [230, 400]), p(230, 400))
    expect(backShort.state).toMatchObject({ face: 'back', turn: 180 })
  })

  it('lets a fast flick decide the face within the velocity window and ignores stale samples', () => {
    expect(SHELF_FLIP_VELOCITY_DEG_PER_MS).toBe(0.5)
    const front = createShelfFlipState()
    let flick = shelfFlipPress(front, p(200, 400, 0))
    flick = shelfFlipMove(flick, p(190, 400, 16), 140)
    // 10 px left in 16 ms = 180/140 * 10 / 16 ≈ 0.804 deg/ms, past the 0.5 threshold though turn is only 12.9°.
    expect(flick.turn).toBeLessThan(90)
    const released = shelfFlipRelease(flick, p(190, 400, 20))
    expect(released).toMatchObject({ outcome: 'flip', moved: true })
    expect(released.state.face).toBe('back')

    // A flick right from the back face returns to front the same way.
    const back = createShelfFlipState('back')
    let rightFlick = shelfFlipPress(back, p(100, 400, 0))
    rightFlick = shelfFlipMove(rightFlick, p(110, 400, 16), 140)
    expect(rightFlick.turn).toBeGreaterThan(90)
    expect(shelfFlipRelease(rightFlick, p(110, 400, 20)).outcome).toBe('flip')
    expect(shelfFlipRelease(rightFlick, p(110, 400, 20)).state.face).toBe('front')

    // Pausing longer than the velocity window drops the velocity: the small turn stays on front.
    expect(SHELF_VELOCITY_WINDOW_MS).toBe(100)
    const paused = shelfFlipRelease(flick, p(190, 400, 16 + SHELF_VELOCITY_WINDOW_MS + 1))
    expect(paused).toMatchObject({ outcome: 'stay', moved: true })
    expect(paused.state.face).toBe('front')
  })

  it('cancels a drag (vertical scroll / pointercancel) back to the committed face without a flip', () => {
    const front = createShelfFlipState()
    const dragged = drag(front, [200, 400], [100, 430])
    expect(dragged.turn).toBeGreaterThan(90)
    const cancelled = shelfFlipCancel(dragged)
    expect(cancelled).toMatchObject({ face: 'front', turn: 0, tilt: 0, phase: 'settling', pointerId: null, velocity: 0 })
    expect(shelfFlipCancel(cancelled)).toBe(cancelled)
    // A vertical scroll from rest cancels without leaving idle.
    expect(shelfFlipCancel(front)).toBe(front)
  })

  it('drops the 3D turn and tilt for Reduce Motion and makes taps/arrows instant', () => {
    const animated = shelfFlipToggle(createShelfFlipState())
    const reduced = shelfFlipSetReduced(animated, true)
    expect(reduced).toMatchObject({ face: 'back', turn: 180, tilt: 0, phase: 'idle', reduced: true, pointerId: null })
    // Press/move do nothing while reduced: no drag tilt/turn.
    const pressed = shelfFlipPress(reduced, p(200, 400, 0))
    expect(pressed).toBe(reduced)
    expect(shelfFlipMove(pressed, p(100, 420, 16), 140)).toBe(pressed)
    const toggled = shelfFlipToggle(reduced)
    expect(toggled).toMatchObject({ face: 'front', turn: 0, tilt: 0, phase: 'idle' })
    const arrowed = shelfFlipKey(reduced, 'ArrowRight')
    expect(arrowed.state).toMatchObject({ face: 'back', turn: 180, phase: 'idle' })
    // Turning Reduce Motion off keeps the face at rest.
    const restored = shelfFlipSetReduced(reduced, false)
    expect(restored).toMatchObject({ reduced: false, face: 'back', turn: 180, phase: 'idle', tilt: 0 })
  })

  it('interrupts a settle with a new press, ignores mismatched pointers and ends settling', () => {
    const settling = shelfFlipShowFace(createShelfFlipState(), 'back')
    const mid = { ...settling, turn: 95, phase: 'settling' as const }
    const interrupted = shelfFlipPress(mid, p(120, 400, 50, 2))
    expect(interrupted).toMatchObject({ phase: 'dragging', pointerId: 2, startX: 120, startY: 400, startTurn: 95 })
    // A second pointer while dragging is ignored; wrong pointer move/release are ignored.
    expect(shelfFlipPress(interrupted, p(10, 10, 60, 3))).toBe(interrupted)
    expect(shelfFlipMove(interrupted, p(10, 10, 60, 3), 140)).toBe(interrupted)
    expect(shelfFlipRelease(interrupted, p(10, 10, 60, 3))).toMatchObject({ outcome: 'ignored', moved: false })
    expect(shelfFlipSettleEnd(settling)).toMatchObject({ phase: 'idle', velocity: 0 })
    const idle = createShelfFlipState()
    expect(shelfFlipSettleEnd(idle)).toBe(idle)
    // Non-finite pointer samples are rejected by press/move.
    expect(shelfFlipPress(idle, p(Number.NaN, 0, 0))).toBe(idle)
    expect(shelfFlipMove(interrupted, p(Number.NaN, 0, 60, 2), 140)).toBe(interrupted)
    expect(SHELF_FLIP_SETTLE_MS).toBe(450)
  })
})

describe('DetailVolume component contract', () => {
  it('builds the live front/spine/page-edge/back volume in CSS 3D, not WebGL or a canvas', () => {
    for (const id of ['front', 'spine', 'pageEdge', 'back']) {
      expect(volume).toContain(`data-testid="book.volume.${id}"`)
    }
    expect(volume).toContain('data-testid="book.volume"')
    expect(volume).toContain('transform-style: preserve-3d')
    expect(volume).toContain('backface-visibility: hidden')
    expect(volume).toContain('rotateY(var(--volume-turn')
    expect(volume).toContain('translateZ(calc(var(--volume-thickness) / 2))')
    expect(volume).toContain('rotateY(180deg) translateZ')
    expect(volume).toContain('rotateY(-90deg) translateZ')
    expect(volume).toContain('rotateY(90deg) translateZ')
    expect(volume).not.toMatch(/from ['"]three['"]/)
    expect(volume).not.toMatch(/@tresjs/)
    expect(volume).not.toMatch(/#layers\/regal/)
    expect(volume).not.toContain('<canvas')
    expect(volume).not.toMatch(/WebGLRenderingContext|getContext\(['"]webgl/)
    expect(volume).not.toMatch(/\bnew WebGL/)
    expect(volume).not.toContain('requestAnimationFrame')
  })

  it('marks the turn surface for the sheet drag pipeline and never disables vertical scrolling', () => {
    expect(volume).toContain('data-no-swipe')
    expect(volume).toContain('touch-action: pan-y pinch-zoom')
    expect(volume).not.toContain('touch-action: none')
    expect(volume).toContain('data-testid="book.volume.flip"')
  })

  it('offers the accessible button, keyboard controls and polite face summary', () => {
    expect(volume).toMatch(/<button\s+type="button"/)
    expect(volume).toContain(':aria-label="label"')
    expect(volume).toContain(':aria-describedby="summaryId"')
    expect(volume).toContain('role="status"')
    expect(volume).toContain('aria-live="polite"')
    expect(volume).toContain('data-testid="book.volume.summary"')
    expect(volume).toContain('aria-hidden="true"')
    expect(volume).toContain('@click="onClick"')
    expect(volume).toContain('@keydown="onKeydown"')
    expect(volume).toContain('shelfFlipKey(')
    expect(volume).toContain('shelfFlipToggle(')
    expect(volume).toContain('shelfVolumeFlipLabelOf(')
    expect(volume).toContain('shelfVolumeSummaryOf(')
    expect(volume).toContain('useId()')
  })

  it('handles pointer drag, release settle, cancel on a vertical scroll and pointer capture loss', () => {
    expect(volume).toContain('@pointerdown="onPointerDown"')
    expect(volume).toContain("window.addEventListener('pointermove'")
    expect(volume).toContain("window.addEventListener('pointerup'")
    expect(volume).toContain("window.addEventListener('pointercancel'")
    expect(volume).toContain('shelfFlipPress(')
    expect(volume).toContain('shelfFlipMove(')
    expect(volume).toContain('shelfFlipRelease(')
    expect(volume).toContain('shelfFlipCancel(')
    expect(volume).toContain('getBoundingClientRect()')
    expect(volume).toContain('suppressNextClick()')
    expect(volume).toContain('event.pointerType')
    expect(volume).toContain('event.isPrimary')
    expect(volume).toContain('@transitionend="onTransitionEnd"')
    expect(volume).toContain('shelfFlipSettleEnd(')
  })

  it('falls back flat with a short fade under Reduce Motion and keeps the accessible switch', () => {
    expect(volume).toContain("matchMedia('(prefers-reduced-motion: reduce)')")
    expect(volume).toContain("addEventListener('change', onMediaChange)")
    expect(volume).toContain("removeEventListener('change', onMediaChange)")
    expect(volume).toContain('shelfFlipSetReduced(')
    expect(volume).toContain(':data-reduced="reduced ?')
    expect(volume).toContain('.detail-volume[data-reduced]')
    expect(volume).toContain('transition: opacity var(--duration-quick)')
    expect(volume).toContain('perspective: none')
    expect(volume).toContain('transform: none')
    expect(volume).toContain('transition: none')
    expect(volume).toContain('@media (prefers-reduced-motion: reduce)')
    // Reduced motion still uses the same native button and live summary.
    expect(volume).toContain('shelfVolumeSummaryOf(')
  })

  it('cleans up every listener, timer and drag on unmount and falls back to cloth when artwork fails', () => {
    expect(volume).toContain('onBeforeUnmount(() => {')
    expect(volume).toContain('clearSettleTimer()')
    expect(volume).toContain('clearSuppressTimer()')
    expect(volume).toContain("window.removeEventListener('pointermove'")
    expect(volume).toContain("window.removeEventListener('pointerup'")
    expect(volume).toContain("window.removeEventListener('pointercancel'")
    expect(volume).toContain('dragPointer = null')
    expect(volume).toContain('flip.value = shelfFlipCancel(flip.value)')
    expect(volume).toContain('@error="coverFailed = true"')
    expect(volume).toContain('data-testid="book.volume.cloth"')
    expect(volume).toContain('showCover')
  })

  it('uses only existing message keys and no hard-coded copy', () => {
    const en = JSON.parse(readFileSync(join(web, 'i18n/locales/en.json'), 'utf8')) as Record<string, unknown>
    const de = JSON.parse(readFileSync(join(web, 'i18n/locales/de.json'), 'utf8')) as Record<string, unknown>
    const lookup = (root: Record<string, unknown>, key: string) =>
      key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), root)
    for (const key of ['book.coverFront', 'book.coverBack', 'book.backSummary', 'book.backSummaryAuthor', 'book.backSummaryIsbn', 'shelf.detail.frontCover']) {
      expect(lookup(en, key), key).toBeTruthy()
      expect(lookup(de, key), key).toBeTruthy()
    }
    for (const key of ['book.coverFront', 'book.coverBack', 'book.backSummary', 'book.backSummaryAuthor', 'book.backSummaryIsbn', 'shelf.detail.frontCover']) {
      expect(volume).toContain(`t('${key}'`)
    }
  })

  it('stays unreachable from R2/row/non-sheet entry points (M2 wires the Book sheet host only)', () => {
    expect(volume).not.toContain('useBookDetail')
    expect(volume).not.toContain('createShelfRowBridge')
    expect(volume).not.toContain('shelfRowBridge')
    expect(volume).not.toContain('history.')
    expect(volume).not.toContain('useRouter')
    expect(volume).not.toContain('DetailSheet')
    expect(volume).not.toContain('DetailBody')
    // M2 owns the measured flight wiring (composables/useShelfBookFlight.ts, book/DetailSheet, book/DetailBody);
    // the volume still renders its own faces only and the kernel still imports no component, Three or WebGL.
    expect(flight).not.toMatch(/from ['"][^'"]*DetailVolume/)
    expect(flight).not.toMatch(/from ['"]three['"]/)
    expect(flight).not.toMatch(/@tresjs/)
    expect(flight).not.toMatch(/#layers\/regal/)
    expect(flight).not.toMatch(/WebGLRenderingContext|getContext\(['"]webgl/)
    expect(flight).not.toMatch(/\bnew WebGL/)
    for (const runner of ['composables/useBookDetail.ts', 'utils/shelfRowBridge.ts', 'components/shelf/Row.vue']) {
      expect(read(runner), runner).not.toContain('DetailVolume')
      expect(read(runner), runner).not.toContain('shelfBookFlight')
    }
    // M2's own wiring imports the frozen kernel and the live volume from these two owned hosts.
    expect(read('components/book/DetailBody.vue')).toContain('DetailVolume')
    expect(read('components/book/DetailBody.vue')).toContain('useShelfBookFlight')
    expect(read('components/book/DetailSheet.vue')).toContain('useShelfBookFlight')
    expect(read('composables/useShelfBookFlight.ts')).toContain('shelfBookFlight')
  })
})
