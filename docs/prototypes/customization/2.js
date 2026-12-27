window.Mocks = window.Mocks || {}
window.Mocks['2'] = function (root, data, say) {
  const { header, reset, darkMode, palette, row, progress, bind } = mockControls(root, data, say)
  const { state, books } = data
  let active = 0

  root.innerHTML = `
    ${header()}
    <figure class="room" aria-label="Home preview">
      <header><h2>Currently reading</h2><span class="theme-sample"></span></header>
      <div class="mini-books"></div>
      <div class="mini-dock" aria-hidden="true"></div>
    </figure>
    <div class="rowgroup">
      ${darkMode}
      ${row('glass')}
      <div class="ui-row accent-row"><span class="label">Accent</span>${palette}</div>
    </div>
    <div class="rowgroup">
      ${row('readingLayout')}
      ${row('progress')}
      ${row('titles')}
    </div>
    ${reset}`

  const dock = root.querySelector('.mini-dock')
  document.querySelectorAll('.tabbar .tab svg').forEach(icon => dock.append(icon.cloneNode(true)))
  const shelf = root.querySelector('.mini-books')
  const sample = root.querySelector('.theme-sample')

  function drawBooks() {
    shelf.dataset.layout = state.readingLayout
    shelf.dataset.titles = state.titles
    shelf.innerHTML = books.map((book, index) => {
      if (index !== active) {
        const side = index === (active + 1) % books.length ? 'right' : 'left'
        return `<button type="button" class="spine ${side}" data-book="${index}" style="--tint:${book.tint}"
          aria-label="Preview ${book.title}"><span>${book.title}</span></button>`
      }
      return `<div class="mini-card" style="--tint:${book.tint};--progress:${progress(book, 'percent')}">
        <span class="jacket art-${index}" aria-hidden="true"></span>
        <div class="details">
          <strong>${book.title}</strong><span>${book.author}</span>
          <div class="track"></div>
          <span class="progress">${progress(book)}</span>
        </div>
      </div>`
    }).join('')
  }
  shelf.onclick = event => {
    const spine = event.target.closest('[data-book]')
    if (!spine) return
    active = Number(spine.dataset.book)
    drawBooks()
    say(`<b>Preview: ${books[active].title}</b>`)
  }
  bind(key => {
    if (key === 'reset') active = 0
    sample.dataset.theme = state.theme
    sample.textContent = data.options.theme.find(option => option.value === state.theme).label
    dock.dataset.glass = state.glass
    if (key !== 'accent') drawBooks()
  })
}
