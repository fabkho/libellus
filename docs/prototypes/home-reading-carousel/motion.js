// Fractional book position is shared by the drag and the spring. Selection
// (buttons, focus and announcements) changes only when a destination is chosen.
function carousel(onUpdate) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const clamp = (x, min, max) => Math.max(min, Math.min(max, x))
  const loop = () => current === 2 && books.length > 2
  const wrap = i => (i % books.length + books.length) % books.length
  const bound = x => loop() ? x : clamp(x, 0, books.length - 1)
  const speed = () => $('#slow').checked ? 2 : 1
  let active = 0, position = 0, frame, openings, drag, suppressClick, wheelTimer

  function offset(i, center) {
    const d = i - center
    return loop() ? d - books.length * Math.round(d / books.length) : d
  }

  // Share exactly one card's worth of space. A direct 1 → 3 tap never opens
  // book 2 in passing, and a second tap starts from the actual widths on screen.
  const mix = (start, target, t) => start.map((width, i) => width * (1 - t) + (i === target ? t : 0))
  function paint(value, widths) {
    position = value
    const center = bound(value)
    if (current === 1) openings = widths || slots.map((_, i) => Number(i === center))
    const shift = clamp(center - 1, 0, books.length - 3)
    stage.style.translate = `${(center - value) * 90}px 0`
    stage.style.setProperty('--shift', -shift)
    slots.forEach((slot, i) => {
      const d = offset(i, center)
      const distance = Math.abs(d)
      if (current === 1) {
        slot.style.setProperty('--open', openings[i])
        slot.style.visibility = openings[i] || (i > shift - 1 && i < shift + 3) ? 'visible' : 'hidden'
      } else {
        slot.style.visibility = distance < 1.4 ? 'visible' : 'hidden'
        slot.style.zIndex = Math.round(100 - distance * 50)
        slot.style.setProperty('--offset', d)
        slot.style.setProperty('--away', Math.min(1, distance))
        slot.style.setProperty('--x', .91 * d + .058 * Math.sin(Math.PI * d))
      }
      picker[i].style.setProperty('--weight', current === 1 ? openings[i] : Math.max(0, 1 - distance))
    })
  }

  function select(index) {
    active = wrap(index)
    gallery.dataset.active = active
    slots.forEach((slot, i) => {
      slot.dataset.pos = offset(i, active)
      slot.querySelector('.card').inert = i !== active
      slot.querySelector('.spine').inert = i === active
      picker[i].setAttribute('aria-pressed', i === active)
    })
    $('.gallery [role=status]').textContent = `${books[active].title}, ${active + 1} of ${books.length}`
  }

  function go(index, velocity = 0, tap = false) {
    if (!books.length) return
    cancelAnimationFrame(frame)
    const from = position
    const to = Math.round(from + offset(bound(index), from))
    const initial = openings
    const remaining = current === 1 ? 1 - initial[to] : Math.abs(from - to)
    select(to)
    if (reduced.matches || (remaining < .001 && Math.abs(from - to) < .001)) {
      paint(active)
      return
    }
    const start = performance.now()
    const durationScale = speed()
    if (current === 1) {
      // A slow hand-off on tap. On release keep the flick velocity and shorten
      // the settle for an almost-open book. The two widths always move together.
      const duration = tap ? $('#duration').valueAsNumber / 1000 : .17 + .35 * remaining
      const slope = clamp(velocity * Math.sign(to - from) * duration / Math.max(remaining, .01), 0, 2.5)
      const morph = now => {
        const t = clamp((now - start) / (1000 * durationScale * duration), 0, 1)
        const ease = t * t * (3 - 2 * t) + t * (1 - t) ** 2 * (tap ? 1.6 * t : slope)
        paint(from + (to - from) * ease, mix(initial, to, ease))
        if (t < 1) frame = requestAnimationFrame(morph)
      }
      frame = requestAnimationFrame(morph)
      return
    }
    const rate = 14
    // Closed-form damped spring, in books/second, independent of the refresh rate.
    const tick = now => {
      const t = Math.max(0, now - start) / (1000 * durationScale)
      const delta = from - to
      const rest = (delta + (velocity + rate * delta) * t) * Math.exp(-rate * t)
      if (t > .8 || (t > .09 && Math.abs(rest) < .001)) {
        frame = null
        paint(active)
      } else {
        paint(to + rest)
        frame = requestAnimationFrame(tick)
      }
    }
    frame = requestAnimationFrame(tick)
  }

  gallery.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0 || drag) return
    suppressClick = false
    if (books.length < 2) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, last: e.clientX, time: e.timeStamp, velocity: 0 }
  }
  gallery.onpointermove = e => {
    if (e.pointerId !== drag?.id) return
    const dx = drag.x - e.clientX
    if (!drag.locked) {
      const dy = Math.abs(drag.y - e.clientY)
      if (Math.max(Math.abs(dx), dy) < 6) return
      suppressClick = true
      if (dy > Math.abs(dx)) { drag = null; return }
      cancelAnimationFrame(frame)
      gallery.setPointerCapture(e.pointerId)
      drag.locked = true
      drag.origin = position
      drag.initial = openings
      drag.from = current === 1 ? openings.indexOf(Math.max(...openings)) : position
      drag.stride = stage.clientWidth * (current === 1 ? .65 : .76)
      gallery.classList.add('dragging')
    }
    const dt = e.timeStamp - drag.time
    if (dt > 0) {
      const v = (drag.last - e.clientX) / dt
      drag.velocity = dt > 85 ? 0 : .35 * drag.velocity + .65 * v
      drag.last = e.clientX
      drag.time = e.timeStamp
    }
    const raw = drag.from + dx / drag.stride
    const edge = bound(raw)
    if (reduced.matches) return
    if (current === 1) {
      const next = bound(drag.from + Math.sign(dx))
      const t = Math.min(1, Math.abs(dx / drag.stride))
      const pull = .32 * Math.tanh((raw - edge) * 3)
      paint(drag.origin + (next - drag.origin) * t + pull, mix(drag.initial, next, t))
    } else paint(edge + .32 * Math.tanh((raw - edge) * 3))
  }
  gallery.onlostpointercapture = gallery.onpointercancel = gallery.onpointerup = e => {
    if (e.type === 'lostpointercapture' && e.target !== gallery) return
    if (e.pointerId !== drag?.id) return
    const gesture = drag
    drag = null
    if (!gesture.locked) return
    gallery.classList.remove('dragging')
    if (e.type !== 'pointerup') return go(active)
    const dx = gesture.x - e.clientX
    const v = e.timeStamp - gesture.time > 80 ? 0 : gesture.velocity
    const velocity = clamp(1000 * v / gesture.stride, -5, 5)
    const projected = gesture.from + dx / gesture.stride + velocity * .13
    const start = Math.round(gesture.from)
    // A fast reversal toward the starting point cancels rather than skipping past it.
    const step = (projected - start) * Math.sign(dx) > .3 && Math.abs(dx) >= 14 ? Math.sign(dx) : 0
    go(start + step, velocity)
  }
  gallery.onclick = e => {
    if (suppressClick && e.detail) return
    const book = e.target.closest('[data-book]')
    if (!book) return
    const index = Number(book.dataset.book)
    if (e.target.closest('.btn') && index === active) return onUpdate(index)
    if (index === active) return
    if (!e.detail && e.target.closest('.spine')) gallery.focus({ preventScroll: true })
    go(index, 0, true)
  }
  gallery.onkeydown = e => {
    const targets = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: books.length - 1 }
    if (!(e.key in targets)) return
    e.preventDefault()
    go(targets[e.key])
    if (e.target.closest('.picker')) picker[active].focus()
    else gallery.focus({ preventScroll: true })
  }
  gallery.onwheel = e => {
    if (books.length < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    e.preventDefault()
    if (!wheelTimer && Math.abs(e.deltaX) > 3) go(active + Math.sign(e.deltaX))
    else if (!wheelTimer) return
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => { wheelTimer = null }, 160)
  }
  return function mount(index) {
    cancelAnimationFrame(frame)
    drag = null
    gallery.classList.remove('dragging')
    render()
    gallery.toggleAttribute('data-many', books.length > 3)
    stage.style.setProperty('--neighbors', Math.min(2, books.length - 1))
    if (!books.length) return
    slots.forEach(slot => {
      const back = slot.querySelector('.coverwrap').cloneNode(true)
      back.classList.add('back')
      slot.querySelector('.card').append(back)
    })
    select(clamp(index, 0, books.length - 1))
    paint(active)
  }
}
