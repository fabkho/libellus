// Shared shell behaviour for docs/prototypes/customization. Static HTML/CSS/JS, no dependencies.
// Each idea file registers window.Mocks[id] = function (root, data, say) and draws the phone's screen.
const params = new URLSearchParams(location.search)
const requested = params.get('idea')
const idea = ['1', '2', '3'].includes(requested) ? requested : '1'
const ideas = { 1: 'Illustrated tiles', 2: 'Live shelf', 3: 'Colour focus' }
document.documentElement.dataset.idea = idea

const note = document.querySelector('.note')
function say(html) {
  if (note) note.innerHTML = html
}

function renderLinks(container, entries, href, current) {
  container.innerHTML = Object.entries(entries)
    .map(([id, name]) => `<a href="${href(id)}" ${id === current ? 'aria-current="page"' : ''}>${id}. ${name}</a>`)
    .join('')
}

const switcher = document.querySelector('.switcher')
if (switcher) renderLinks(switcher, ideas, id => `?idea=${id}`, idea)

let reading
if (idea === '2') {
  const readingIdeas = window.ReadingIdeas
  const requestedReading = params.get('reading')
  reading = Object.hasOwn(readingIdeas, requestedReading) ? requestedReading : '1'
  const readingSwitcher = document.querySelector('.reading-switcher')
  renderLinks(readingSwitcher.querySelector('.switcher'), readingIdeas, id => `?idea=2&amp;reading=${id}`, reading)
  readingSwitcher.hidden = false
}

// Native inputs keep keyboard selection and the platform colour dialogue intact across updates.
function mockControls(root, data, say) {
  const { labels, state, defaults, options } = data
  const colors = data.books.map(book => book.tint)
  const cover = (i, x, y, w, h) => `
    <svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 20 30" preserveAspectRatio="none">
      <rect width="20" height="30" rx="2" fill="${colors[i]}"/>
      <circle cx="13" cy="11" r="5" fill="#fff4de" opacity=".8"/>
      <path d="M0 22 11 12 20 19V30H0Z" fill="#211923" opacity=".52"/>
      <path d="M2 0v30" stroke="#000" opacity=".25"/>
    </svg>`
  const layouts = {
    accordion: `
      <rect x="3" y="7" width="54" height="54" rx="6" fill="var(--card)"/>
      ${cover(0, 8, 14, 19, 29)}
      <path d="M33 21h17m-17 6h12" stroke="var(--print)" stroke-width="3" stroke-linecap="round"/>
      <path d="M9 51h42" stroke="#625b53" stroke-width="3" stroke-linecap="round"/>
      <path d="M9 51h18" stroke="var(--color-accent)" stroke-width="3" stroke-linecap="round"/>
      ${[1, 2].map(i => `<g transform="translate(${47 + i * 14} 7)">
        <rect width="11" height="54" rx="4" fill="${colors[i]}" opacity=".72"/>
        <path d="M5.5 8v22m0 13v3" stroke="#fff4de" stroke-width="2" stroke-linecap="round"/>
      </g>`).join('')}`,
    depth: `
      <g opacity=".65">${cover(2, 4, 13, 26, 37)}${cover(1, 58, 13, 26, 37)}</g>
      <rect x="18" y="3" width="52" height="56" rx="6" fill="var(--card)" stroke="#171512" stroke-width="2"/>
      ${cover(0, 31, 8, 26, 38)}
      <path d="M30 52h28" stroke="var(--print)" stroke-width="3" stroke-linecap="round"/>
      <circle cx="37" cy="65" r="1.6" fill="#706961"/><circle cx="44" cy="65" r="2" fill="var(--color-accent)"/><circle cx="51" cy="65" r="1.6" fill="#706961"/>`,
  }
  const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
  const header = () => `
    <div class="topbar">
      <button type="button" class="round" aria-label="Back to Settings">${icon('m15 5-7 7 7 7')}</button>
      <button type="button" class="theme-toggle" data-theme-toggle>
        <span class="theme-icon" aria-hidden="true"></span>
        <span class="theme-label" aria-hidden="true"></span>
      </button>
    </div>
    <h1 class="large-title">Customization</h1>`
  const reset = `<button type="button" class="reset" data-reset>${icon('M3 4v6h6M4 9a8.5 8.5 0 1 1 .5 7')}Reset to defaults</button>`
  const tick = `<svg class="tick" aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>`
  const themeIcons = {
    dark: icon('M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z'),
    light: icon('M12 8a4 4 0 1 1 0 8 4 4 0 1 1 0-8M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19'),
  }
  function sample(key, value) {
    if (key === 'readingLayout') return `<svg class="layout-art" viewBox="0 0 88 68" aria-hidden="true">${layouts[value]}</svg>`
    if (key === 'titles') return `<span class="title-example ${value}" aria-hidden="true">${data.books[0].title}</span>`
    return `<span class="sample ${value}" aria-hidden="true"></span>`
  }
  function tiles(key, illustrate = true) {
    return `<div class="tiles ${key}" role="radiogroup" aria-label="${labels[key]}">
      ${options[key].map(({ value, label }) => `
        <label class="tile">
          <input type="radio" name="${key}" value="${value}">
          ${illustrate ? sample(key, value) : ''}
          <span>${label}</span>${tick}
        </label>`).join('')}
    </div>`
  }
  function section(key, content = tiles(key)) {
    return `<section class="section"><h2 class="eyebrow">${labels[key]}</h2>${content}</section>`
  }
  function palette(showName = false) {
    return section('accent', `<div class="palette" role="group" aria-label="${labels.accent}">
      ${options.accent.map(({ value, label }) => `
        <button type="button" class="swatch" value="${value}" style="--swatch:${value}" aria-label="${label}" title="${label}">${tick}</button>`).join('')}
      <label class="picker">
        ${showName ? '<span class="colour-name"></span>' : ''}
        <span class="hex"></span>
        ${icon('m14 5 5 5m-3-3 3-3a2 2 0 0 1 3 3l-3 3M5 15l9-9 4 4-9 9-5 1z')}
        <input type="color" name="accent" aria-label="Custom accent colour">
      </label>
    </div>`)
  }
  function bind(preview = () => {}) {
    const picker = root.querySelector('[name="accent"]')
    const toggle = root.querySelector('[data-theme-toggle]')
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

    /** No explicit choice follows the device; the CSS tokens do the same via prefers-color-scheme. */
    function themeNow() {
      return state.theme ?? (systemDark.matches ? 'dark' : 'light')
    }

    function applyTheme() {
      const theme = themeNow()
      if (state.theme) document.documentElement.dataset.theme = state.theme
      else document.documentElement.removeAttribute('data-theme')
      const current = options.theme.find(option => option.value === theme)
      const other = options.theme.find(option => option.value !== theme)
      const action = `Switch to ${(other?.label ?? (theme === 'dark' ? 'Light' : 'Dark')).toLowerCase()} mode`
      toggle.dataset.mode = theme
      toggle.querySelector('.theme-icon').innerHTML = themeIcons[theme]
      toggle.querySelector('.theme-label').textContent = current?.label ?? theme
      toggle.setAttribute('aria-label', action)
      toggle.setAttribute('title', action)
      return theme
    }

    function update(key) {
      const theme = applyTheme()
      root.querySelectorAll('[type="radio"]').forEach(input => { input.checked = state[input.name] === input.value })
      const name = root.querySelector('.colour-name')
      if (name) name.textContent = options.accent.find(option => option.value === state.accent)?.label ?? 'Custom'
      root.style.setProperty('--picked', state.accent)
      root.querySelectorAll('.swatch').forEach(button => button.setAttribute('aria-pressed', button.value === state.accent))
      if (picker.value !== state.accent) picker.value = state.accent
      root.querySelector('.hex').textContent = state.accent.toUpperCase()
      preview(key, theme)
    }

    function choose(key, value) {
      state[key] = value
      update(key)
      const label = options[key].find(option => option.value === value)?.label ?? value.toUpperCase()
      say(`<b>${labels[key]}: ${label}</b>`)
    }

    root.oninput = ({ target }) => {
      if (target === picker || target.matches('.tile input[type="radio"]')) choose(target.name, target.value)
    }
    root.querySelectorAll('.swatch').forEach(button => { button.onclick = () => choose('accent', button.value) })
    toggle.onclick = () => {
      state.theme = themeNow() === 'dark' ? 'light' : 'dark'
      update('theme')
      say(`<b>Theme: ${state.theme === 'dark' ? 'Dark' : 'Light'}</b> — chosen for this mock.`)
    }
    systemDark.addEventListener('change', () => {
      if (!state.theme) update('system')
    })
    root.querySelector('.round').onclick = () => say('Back returns to Settings in the app.')
    root.querySelector('[data-reset]').onclick = () => {
      Object.assign(state, defaults)
      update('reset')
      say('Reset to mock defaults.')
    }
    update()
  }
  return { header, reset, palette, tiles, section, bind }
}

const root = document.getElementById('app')
const mocks = window.Mocks
if (idea === '1' && mocks) mocks['1'](root, window.MOCK, say, reading)
else if (idea === '2' && mocks) mocks['2'](root, window.MOCK, say, reading)
else if (idea === '3' && mocks) mocks['3'](root, window.MOCK, say, reading)
else if (root) root.innerHTML = '<p class="intro" style="padding-top:40px">Mock not loaded.</p>'
