window.Mocks = window.Mocks || {}
window.Mocks['2'] = function (root, data, say) {
  const { header, tiles, section, palette, reset, bind } = mockControls(root, data, say)
  const { state, books } = data
  let active = 0

  const preview = `<figure class="shelf">
    <figcaption>Currently reading</figcaption>
    <div class="mini-books"></div>
  </figure>`
  root.innerHTML = `
    ${header(tiles('theme'))}
    ${palette()}
    ${section('glass')}
    ${section('readingLayout', tiles('readingLayout', false) + preview)}
    ${section('titles')}
    ${reset}`

  const shelf = root.querySelector('.mini-books')
  function drawBooks() {
    shelf.innerHTML = books.map((book, index) => {
      if (index !== active) {
        const side = index === (active + 1) % books.length ? 'right' : 'left'
        return `<button type="button" class="spine ${side}" data-book="${index}" style="--tint:${book.tint}"
          aria-label="Preview ${book.title}"><span>${book.title}</span></button>`
      }
      return `<div class="mini-card" style="--tint:${book.tint};--read:${100 * book.page / book.total}%">
        <span class="jacket art-${index}" aria-hidden="true"></span>
        <div class="details">
          <strong>${book.title}</strong><span>${book.author}</span>
          <div class="track"></div>
          <span class="figures">${book.page} / ${book.total}</span>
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
    shelf.dataset.theme = state.theme
    shelf.dataset.layout = state.readingLayout
    shelf.dataset.titles = state.titles
    shelf.dataset.glass = state.glass
    if (!key || key === 'reset') {
      active = 0
      drawBooks()
    }
  })
}
