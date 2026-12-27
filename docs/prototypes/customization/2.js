window.Mocks = window.Mocks || {}
window.Mocks['2'] = function (root, data, say) {
  if (!root) return
  const settings = [
    ['theme', 'Theme', ['system', 'light', 'dark']],
    ['glass', 'Glass', ['strong', 'medium', 'off']],
    ['readingLayout', 'Reading cards', ['list', 'accordion', 'depth']],
  ]
  const defaults = {}
  const state = {}
  const options = {}
  for (const [key, , values] of settings) {
    options[key] = data?.options?.[key]?.length ? data.options[key] : values.map(value => ({
      value, label: value[0].toUpperCase() + value.slice(1),
    }))
    defaults[key] = data?.defaults?.[key] ?? values[0]
    state[key] = data?.state?.[key] ?? defaults[key]
  }
  const books = data?.books?.filter(Boolean).slice(0, 3) ?? []
  let active = 0

  function row([key, label]) {
    return `<div class="ui-row">
      <span class="label">${label}</span>
      <div class="seg" data-key="${key}" role="radiogroup" aria-label="${label}"
           style="--n:${options[key].length};--i:0">
        <span class="seg-ind"></span>
        ${options[key].map(({ value, label }) => `
          <button type="button" class="seg-opt" role="radio" value="${value}">${label}</button>`).join('')}
      </div>
    </div>`
  }

  root.innerHTML = `
    <div class="topbar">
      <button class="round" type="button" aria-label="Back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
    </div>
    <h1 class="large-title">Customization</h1>
    <p class="intro">Appearance and reading cards, kept on this device.</p>
    <figure class="home-preview" aria-label="Home preview">
      <div class="room">
        <header><h2>Currently reading</h2><span class="theme-sample"></span></header>
        <div class="mini-books"></div>
        <div class="mini-dock" aria-hidden="true"></div>
      </div>
      <figcaption aria-live="polite"></figcaption>
    </figure>
    <div class="rowgroup">${settings.map(row).join('')}</div>
    <button class="reset" type="button">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M4 9a8.5 8.5 0 1 1 .5 7"/></svg>
      Reset to defaults
    </button>`

  const dock = root.querySelector('.mini-dock')
  document.querySelectorAll('.tabbar .tab svg').forEach(icon => dock.append(icon.cloneNode(true)))
  const shelf = root.querySelector('.mini-books')
  const sample = root.querySelector('.theme-sample')
  const selected = key => options[key].find(option => option.value === state[key]) ?? options[key][0]

  function drawBooks() {
    shelf.dataset.layout = state.readingLayout
    shelf.innerHTML = books.map(({ title, author, page, total, tint }, index) => {
      const percent = total ? Math.min(100, Math.max(0, Math.round(100 * (page || 0) / total))) : 0
      const style = `--tint:${tint || 'var(--color-accent)'};--progress:${percent}%`
      if (state.readingLayout !== 'list' && index !== active) {
        const side = index === (active + 1) % books.length ? 'right' : 'left'
        return `<button type="button" class="spine ${side}" data-book="${index}" style="${style}"
          aria-label="Preview ${title}"><span>${title}</span></button>`
      }
      return `<div class="mini-card" style="${style}">
        <span class="jacket art-${index}" aria-hidden="true"></span>
        <div class="details">
          <strong>${title ?? ''}</strong><span>${author ?? ''}</span>
          <div class="track"></div>
        </div>
        <span class="progress">${percent}%</span>
      </div>`
    }).join('') || '<p>No books in progress</p>'
  }

  function update() {
    root.querySelectorAll('.seg').forEach(group => {
      const key = group.dataset.key
      group.style.setProperty('--i', options[key].indexOf(selected(key)))
      group.querySelectorAll('button').forEach(button => {
        button.setAttribute('aria-checked', String(button.value === selected(key).value))
      })
    })
    sample.dataset.theme = state.theme
    sample.textContent = selected('theme').label
    dock.dataset.glass = state.glass
    drawBooks()
    root.querySelector('figcaption').textContent = settings.map(([key]) => selected(key).label).join(' · ')
  }

  const notes = {
    theme: 'The sample changes; the phone stays dark.',
    glass: 'Compare the floating strip below the books.',
    readingLayout: 'The same books, rearranged on Home.',
  }
  for (const [key, label] of settings) {
    const group = root.querySelector(`[data-key="${key}"]`)
    group.onclick = event => {
      const button = event.target.closest('button')
      if (!button) return
      state[key] = button.value
      update()
      say?.(`<b>${label}: ${selected(key).label}</b> — ${notes[key]}`)
    }
  }
  shelf.onclick = event => {
    const spine = event.target.closest('[data-book]')
    if (!spine) return
    active = Number(spine.dataset.book)
    drawBooks()
    say?.(`<b>Preview: ${books[active].title}</b> — Now at the front.`)
  }
  root.querySelector('.round').onclick = () => say?.('<b>Back</b> — Returns to Settings in the app.')
  root.querySelector('.reset').onclick = () => {
    Object.assign(state, defaults)
    active = 0
    update()
    say?.('<b>Reset: Defaults</b> — System · Strong · List.')
  }
  update()
}
