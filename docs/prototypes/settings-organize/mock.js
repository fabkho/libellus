// Shared behaviour for the settings-organization mocks. Static HTML + vanilla JS, no dependencies.
// Screens are hash-routed (#profile / #advanced or #profile / #settings) so browser Back works too;
// the in-mock round Back button returns to #profile. Switches toggle, segmented choices slide, the
// check-for-new-version row reports a result, and rows that open a sheet or page elsewhere in the app
// name what they open in the tap note under the phone (nothing is mocked beyond the two screens).
const root = document.documentElement
root.dataset.theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light'

const screens = [...document.querySelectorAll('[data-screen]')]
const home = screens[0]?.dataset.screen ?? 'profile'
const note = document.querySelector('[data-tapnote]')

function say(html) {
  if (note) note.innerHTML = html
}

function route() {
  const hash = location.hash.replace(/^#/, '')
  const name = screens.some((s) => s.dataset.screen === hash) ? hash : home
  for (const s of screens) s.hidden = s.dataset.screen !== name
  const active = screens.find((s) => s.dataset.screen === name)
  if (active) active.scrollTop = 0
  layoutSegments()
}
function go(name) {
  location.hash = `#${name}`
}
function back() {
  history.replaceState(null, '', `#${home}`)
  route()
}
window.addEventListener('hashchange', route)

// Round Back buttons and rows/gear that lead to the other screen.
for (const el of document.querySelectorAll('[data-back]')) el.addEventListener('click', back)
for (const el of document.querySelectorAll('[data-go]')) {
  el.addEventListener('click', () => {
    go(el.dataset.go)
    say(`<b>${el.dataset.dest ?? 'Opened'}</b> → the second screen of this mock.`)
  })
}

// Switches (role=switch, aria-checked): the Dark mode one switches the room, as in the app.
for (const el of document.querySelectorAll('[data-switch]')) {
  el.addEventListener('click', () => {
    if (el.dataset.switch === 'dark') {
      const on = root.dataset.theme !== 'dark'
      root.dataset.theme = on ? 'dark' : 'light'
      el.setAttribute('aria-checked', String(on))
      el.querySelector('.switch')?.setAttribute('aria-checked', String(on))
      say(`<b>Dark mode ${on ? 'on' : 'off'}</b> — the mock switches theme, as the app does.`)
      return
    }
    const on = el.getAttribute('aria-checked') !== 'true'
    el.setAttribute('aria-checked', String(on))
    el.querySelector('.switch')?.setAttribute('aria-checked', String(on))
    say(`<b>${el.dataset.switch === 'friends' ? 'Friends tab' : el.dataset.label ?? 'Setting'} ${on ? 'on' : 'off'}</b> — toggled in the mock.`)
  })
}

// UiSegmented compact: one indicator that slides between the options.
function layoutSegments() {
  for (const seg of document.querySelectorAll('[data-seg]')) {
    const on = seg.querySelector('.opt.on')
    const ind = seg.querySelector('.ind')
    if (on && ind && on.offsetWidth) {
      ind.style.left = `${on.offsetLeft}px`
      ind.style.width = `${on.offsetWidth}px`
    }
  }
}
for (const seg of document.querySelectorAll('[data-seg]')) {
  for (const opt of seg.querySelectorAll('.opt')) {
    opt.addEventListener('click', () => {
      for (const o of seg.querySelectorAll('.opt')) {
        o.classList.toggle('on', o === opt)
        o.setAttribute('aria-checked', String(o === opt))
      }
      layoutSegments()
      const label = seg.dataset.label ?? 'Choice'
      say(`<b>${label}: ${opt.textContent.trim()}</b> — chosen in the mock${seg.dataset.effect ? ` (${seg.dataset.effect})` : ''}.`)
    })
  }
}
window.addEventListener('resize', layoutSegments)
if (document.fonts?.ready) document.fonts.ready.then(layoutSegments)

// Check for new version: the row checks, then the status line under the group says what it found.
for (const el of document.querySelectorAll('[data-update]')) {
  el.addEventListener('click', () => {
    const result = el.closest('.sec')?.querySelector('[data-update-result]')
    const val = el.querySelector('[data-update-value]')
    if (result) {
      result.hidden = false
      result.textContent = 'Checking…'
    }
    if (val) val.textContent = 'Checking…'
    say('<b>Check for new version</b> — looks now; the result line appears under the group.')
    setTimeout(() => {
      if (result) result.textContent = 'You have the latest version.'
      if (val) val.textContent = '1.55.2'
      say('<b>Check for new version</b> — “You have the latest version.”')
    }, 700)
  })
}

// Rows that open a sheet, page or confirm elsewhere in the app: name the destination in the tap note.
for (const el of document.querySelectorAll('[data-dest]')) {
  if (el.matches('[data-go]')) continue
  el.addEventListener('click', () => say(`<b>${el.dataset.dest.split(' → ')[0]}</b> → ${el.dataset.dest.split(' → ').slice(1).join(' → ') || 'opens in the app (not mocked here)'}.`))
}

// The year pills and chart mode toggle for show (the reading sections above the settings are unchanged
// from today's Profile; only the settings half is the design being judged).
for (const pillRow of document.querySelectorAll('[data-pills]')) {
  for (const pill of pillRow.querySelectorAll('.pill')) {
    pill.addEventListener('click', () => {
      for (const p of pillRow.querySelectorAll('.pill')) p.classList.toggle('on', p === pill)
    })
  }
}
for (const nav of document.querySelectorAll('[data-chartnav]')) {
  for (const opt of nav.querySelectorAll('.opt')) {
    opt.addEventListener('click', () => {
      for (const o of nav.querySelectorAll('.opt')) o.classList.toggle('on', o === opt)
    })
  }
}

route()
