// Shared shell behaviour for docs/prototypes/customization. Static HTML/CSS/JS, no dependencies.
// Each idea file registers window.Mocks[id] = function (root, data, say) and draws the phone's screen.
const params = new URLSearchParams(location.search)
const requested = params.get('idea')
const idea = ['1', '2', '3'].includes(requested) ? requested : '1'
const ideas = { 1: 'Quiet rows', 2: 'Live preview', 3: 'Option tiles' }
document.documentElement.dataset.idea = idea

const note = document.querySelector('.note')
function say(html) {
  if (note) note.innerHTML = html
}

const switcher = document.querySelector('.switcher')
if (switcher) {
  switcher.innerHTML = Object.entries(ideas)
    .map(([id, name]) => `<a href="?idea=${id}" ${id === idea ? 'aria-current="page"' : ''}>${id}. ${name}</a>`)
    .join('')
}

// Native inputs keep keyboard selection and the platform colour dialogue intact across updates.
function mockControls(root, data, say) {
  const { labels, state, defaults, options } = data
  const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
  const header = (trailing = '') => `
    <div class="topbar">
      <button type="button" class="round" aria-label="Back to Settings">${icon('m15 5-7 7 7 7')}</button>
      ${trailing}
    </div>
    <h1 class="large-title">Customization</h1>`
  const reset = `<button type="button" class="reset" data-reset>${icon('M3 4v6h6M4 9a8.5 8.5 0 1 1 .5 7')}Reset to defaults</button>`
  const darkMode = `<label class="ui-row dark-mode">
    <span class="lead">${icon('M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z')}
      ${icon('M12 8a4 4 0 1 1 0 8 4 4 0 1 1 0-8M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19')}</span>
    <span class="label">${labels.theme}</span>
    <input type="checkbox" role="switch" name="theme">
  </label>`
  const palette = `<div class="palette" role="group" aria-label="${labels.accent}">
    ${options.accent.map(({ value, label }) => `
      <button type="button" class="swatch" value="${value}" style="--swatch:${value}" aria-label="${label}" title="${label}"></button>`).join('')}
    <label class="picker">
      ${icon('m14 5 5 5m-3-3 3-3a2 2 0 0 1 3 3l-3 3M5 15l9-9 4 4-9 9-5 1z')}
      <span class="hex"></span>
      <input type="color" name="accent" aria-label="Custom accent colour">
    </label>
  </div>`
  function row(key, lead = '', detail = '') {
    return `<div class="ui-row">
      ${lead ? `<span class="lead">${icon(lead)}</span>` : ''}
      <span class="label">${labels[key]}${detail}</span>
      <div class="seg" data-key="${key}" role="radiogroup" aria-label="${labels[key]}" style="--n:${options[key].length}">
        <span class="seg-ind"></span>
        ${options[key].map(({ value, label }) => `<label class="seg-opt">
          <input type="radio" name="${key}" value="${value}">${label}
        </label>`).join('')}
      </div>
    </div>`
  }
  function progress(book, format = state.progress) {
    return format === 'pages' ? `${book.page} / ${book.total}` : `${Math.round(100 * book.page / book.total)}%`
  }
  function bind(preview = () => {}) {
    const picker = root.querySelector('[name="accent"]')
    function update(key) {
      root.querySelector('[name="theme"]').checked = state.theme === 'dark'
      root.querySelectorAll('[type="radio"]').forEach(input => { input.checked = state[input.name] === input.value })
      root.querySelectorAll('.seg').forEach(group => {
        const field = group.dataset.key
        group.style.setProperty('--i', options[field].findIndex(option => option.value === state[field]))
      })
      root.style.setProperty('--picked', state.accent)
      root.querySelectorAll('.swatch').forEach(button => button.setAttribute('aria-pressed', button.value === state.accent))
      if (picker.value !== state.accent) picker.value = state.accent
      root.querySelector('.hex').textContent = state.accent.toUpperCase()
      preview(key)
    }
    function choose(key, value) {
      state[key] = value
      update(key)
      const label = options[key].find(option => option.value === value)?.label ?? value.toUpperCase()
      say(`<b>${labels[key]}: ${label}</b>${key === 'theme' ? '. The phone stays dark.' : ''}`)
    }
    root.oninput = ({ target }) => choose(target.name, target.type === 'checkbox' ? (target.checked ? 'dark' : 'light') : target.value)
    root.querySelectorAll('.swatch').forEach(button => { button.onclick = () => choose('accent', button.value) })
    root.querySelector('.round').onclick = () => say('Back returns to Settings in the app.')
    root.querySelector('[data-reset]').onclick = () => {
      Object.assign(state, defaults)
      update('reset')
      say('Reset to mock defaults.')
    }
    update()
  }
  return { header, reset, darkMode, palette, row, progress, bind }
}

const root = document.getElementById('app')
const render = window.Mocks && window.Mocks[idea]
if (render) render(root, window.MOCK, say)
else if (root) root.innerHTML = '<p class="intro" style="padding-top:40px">Mock not loaded.</p>'
