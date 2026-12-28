window.Mocks = window.Mocks || {}
window.ReadingIdeas = { 1: 'Title tabs', 2: 'Book pager', 3: 'State picker' }
window.Mocks['2'] = function (root, data, say, reading) {
  const { header, tiles, section, palette, reset, bind } = mockControls(root, data, say)
  const { books } = data
  const first = Number(reading) - 1 // Open on a different fixture in each comparison shot.
  let active = first
  let state = 'reading'
  let beforeUpdate = 'reading'

  // Original fixture jackets from ../home-reading-carousel/mock.js, at Home's lg size.
  const art = [
    '<circle cx="53" cy="63" r="24" fill="#ffdc93"/><path fill="#763729" d="M0 80 37 61l45 25v37H0Z"/><path fill="#2a1e22" d="M0 94 82 66v57H0Z"/>',
    '<circle cx="41" cy="71" r="29" fill="#214363"/><path d="M42 35 18 76h24zm3 14v27h14Z" fill="#ffeed2"/><path fill="#123144" d="M0 79Q20 70 40 81T82 79v44H0Z"/>',
    '<circle cx="34" cy="61" r="22" fill="#fbe3be"/><circle cx="45" cy="55" r="21" fill="#45415f"/><path fill="#302a43" d="M0 76 25 86 82 68v55H0Z"/>',
  ]
  function cover({ title, author, tint }) {
    return `<svg class="cover lg glow" aria-hidden="true" viewBox="0 0 82 123">
      <rect width="82" height="123" fill="${tint}"/><rect width="82" height="123" opacity=".17"/>${art[active]}
      <g fill="none" stroke="#ffe2ad" opacity=".35" stroke-width=".45">
        ${Array.from({ length: 8 }, (_, j) => `<path d="M0 ${82 + j * 2}q23 -6 41 1t41 -2"/>`).join('')}
      </g>
      <g text-anchor="middle" fill="#fff7de">
        <text x="41" y="23" font-family="Newsreader, Georgia, serif" font-size="13" font-weight="500">${title}</text>
        <text x="41" y="113" font-family="Geist, sans-serif" font-size="5" letter-spacing="1">${author.toUpperCase()}</text>
      </g>
    </svg>`
  }

  const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
  const pager = `<div class="book-pager" role="group" aria-label="Browse preview books">
    <button type="button" data-step="-1" aria-label="Previous book">${icon('m15 6-6 6 6 6')}</button>
    <span class="figures"><span class="position"></span> / ${books.length}</span>
    <button type="button" data-step="1" aria-label="Next book">${icon('m9 6 6 6-6 6')}</button>
  </div>`
  const picker = `<label class="state-picker">
    <select aria-label="Preview reading state">
      <option value="start">Just started</option>
      <option value="reading" selected>In progress</option>
      <option value="updated">After update</option>
      <option value="end">Last page</option>
    </select>${icon('m7 10 5 5 5-5')}
  </label>`
  const tabs = `<div class="book-tabs" role="group" aria-label="Preview book">
    ${books.map((book, i) => `<button type="button" data-book="${i}">${book.title}</button>`).join('')}
  </div>`
  const preview = `<section class="home-reading" aria-labelledby="reading-heading">
    <div class="sechead">
      <h2 class="eyebrow" id="reading-heading">Currently reading</h2>
      ${reading === '2' ? pager : `<span class="eyebrow">${reading === '3' ? 1 : books.length}</span>`}
      ${reading === '3' ? picker : ''}
    </div>
    <div class="reading-preview" aria-live="polite" aria-atomic="true"></div>
    ${reading === '1' ? tabs : ''}
  </section>`
  root.dataset.reading = reading
  root.innerHTML = `
    ${header()}
    ${palette()}
    ${section('glass')}
    ${section('readingLayout', tiles('readingLayout', false))}
    ${preview}
    ${section('titles')}
    ${reset}`

  // Home's list row, adapted from ../home-card/v2-hierarchy.html and reading/Card.vue.
  // The switch lives outside the article. Neither gallery layout changes this component.
  const home = root.querySelector('.home-reading')
  const stage = home.querySelector('.reading-preview')
  const select = home.querySelector('select')
  function drawCard() {
    const book = books[active]
    const { title, author, total, tint } = book
    const end = state === 'end'
    const updated = state === 'updated'
    const previousPage = beforeUpdate === 'start' ? 0 : book.page
    const page = { start: 0, reading: book.page, updated: previousPage + 24, end: total }[state]
    const percent = Math.round(page / total * 100)
    const action = end ? 'Finish' : updated ? 'Undo' : 'Update'
    stage.innerHTML = `<article class="card" style="--tint:${tint};--at:${percent}%">
      <div class="amb"></div>
      <div class="card-cover">${cover(book)}</div>
      <div class="card-details">
        <button type="button" class="card-menu" aria-label="More options for ${title}">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>
          </svg>
        </button>
        <div class="card-link">
          <span class="card-title book-title">${title}</span>
          <span class="card-author">${author}</span>
        </div>
        <div class="card-bar">
          ${end ? '' : `<div class="marks figures" aria-hidden="true" style="--cur-w:${String(page).length}ch;--total-w:${String(total).length}ch">
            <span class="mark cur">${page}</span><span class="mark total">${total}</span><span class="pin"></span>
          </div>`}
          <div class="bar" role="progressbar" aria-label="Reading progress" aria-valuenow="${percent}"
            aria-valuetext="${percent}% · page ${page} of ${total}"><i></i></div>
        </div>
        <div class="card-footer">
          <p class="prog">${end ? 'The end.' : `<span class="pct figures">${percent}%</span>`}
            ${updated ? '<span class="gain figures">+24</span>' : ''}
          </p>
          <button type="button" class="card-action ${end ? 'primary' : updated ? 'plain' : 'quiet'}">
            ${end ? icon('m4 12 5 5L20 6') : ''}${action}
          </button>
        </div>
      </div>
    </article>`
    if (select) select.value = state
    if (reading === '2') home.querySelector('.position').textContent = active + 1
    home.querySelectorAll('[data-book]').forEach((tab, i) => tab.setAttribute('aria-pressed', i === active))
    root.querySelectorAll('.title-example').forEach(sample => { sample.textContent = title })
  }

  if (select) select.onchange = () => {
    state = select.value
    beforeUpdate = 'reading'
    drawCard()
  }
  home.onclick = event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.matches('.card-menu')) return say(`Read together opens for ${books[active].title} on Home.`)
    const action = button.matches('.card-action')
    const restoreFocus = action && document.activeElement === button
    if (action) {
      if (state === 'end') return say('Finish opens the Finish sheet on Home.')
      if (state === 'updated') state = beforeUpdate
      else {
        beforeUpdate = state
        state = 'updated'
      }
    } else {
      const { book, step } = button.dataset
      active = step ? (active + Number(step) + books.length) % books.length : Number(book)
      state = 'reading'
      beforeUpdate = 'reading'
    }
    drawCard()
    if (restoreFocus) stage.querySelector('.card-action').focus({ preventScroll: true })
    say(`<b>Preview: ${books[active].title}</b>`)
  }

  bind(key => {
    root.closest('.phone').dataset.glass = data.state.glass
    home.dataset.titles = data.state.titles
    if (!key || key === 'reset') {
      active = first
      state = 'reading'
      beforeUpdate = 'reading'
      drawCard()
    }
  })
}
