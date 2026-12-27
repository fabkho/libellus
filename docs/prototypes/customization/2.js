window.Mocks = window.Mocks || {}
window.ReadingIdeas = { 1: 'Spine shelf', 2: 'Progress board', 3: 'Page deck' }
window.Mocks['2'] = function (root, data, say, reading) {
  const { header, tiles, section, palette, reset, bind } = mockControls(root, data, say)
  const { books } = data
  let active = 0
  let pages = books.map(book => book.page)
  const wrap = index => (index + books.length) % books.length
  const neighbour = step => wrap(active + step)
  const position = () => `${active + 1} / ${books.length}`
  const cardStyle = index => `--tint:${books[index].tint};--read:${100 * pages[index] / books[index].total}%`
  const jacket = index => `<span class="jacket art-${index}" aria-hidden="true"></span>`
  const figures = index => `${pages[index]} / ${books[index].total}`
  const track = '<span class="track" aria-hidden="true"></span>'

  const hint = { 1: 'Tap a spine', 2: 'Tap to feature', 3: '' }[reading]
  const preview = `<figure class="shelf" data-reading="${reading}">
    <figcaption class="shelf-heading" id="shelf-title">Currently reading</figcaption>
    ${hint ? `<span class="shelf-hint">${hint}</span>` : `
      <div class="deck-nav" role="group" aria-label="Browse preview books">
        <button type="button" data-step="-1" aria-label="Previous book">${chevron('m14 6-6 6 6 6')}</button>
        <span class="deck-position"></span>
        <button type="button" data-step="1" aria-label="Next book">${chevron('m10 6 6 6-6 6')}</button>
      </div>`}
    <div class="mini-books" role="group" aria-labelledby="shelf-title"></div>
  </figure>`
  root.innerHTML = `
    ${header()}
    ${palette()}
    ${section('glass')}
    ${section('readingLayout', tiles('readingLayout', false) + preview)}
    ${section('titles')}
    ${reset}`

  const shelf = root.querySelector('.shelf')
  const stage = shelf.querySelector('.mini-books')

  function chevron(path) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
  }

  function openCard(index, content = `${track}<span class="figures">${figures(index)}</span>`) {
    const { title, author } = books[index]
    return `<div class="mini-card glass-panel" style="${cardStyle(index)}">
      ${jacket(index)}
      <div class="details"><strong class="book-title">${title}</strong><span>${author}</span>${content}</div>
    </div>`
  }

  function spine(step) {
    const book = books[neighbour(step)]
    return `<button type="button" class="spine ${step < 0 ? 'left' : 'right'}" data-step="${step}"
      style="--tint:${book.tint}" aria-label="Preview ${book.title}"><span class="book-title">${book.title}</span></button>`
  }

  function board() {
    return books.map((book, index) => `<button type="button" class="board-card glass-panel" data-feature="${index}"
      style="${cardStyle(index)}" aria-label="Feature ${book.title}, page ${pages[index]} of ${book.total}"
      aria-pressed="${active === index}">
      ${jacket(index)}
      <strong class="book-title">${book.title}</strong>
      ${track}<span class="figures">${figures(index)}</span>
    </button>`).join('')
  }

  function deck() {
    shelf.querySelector('.deck-position').textContent = position()
    return `
      <span class="deck-edge left" aria-hidden="true" style="--tint:${books[neighbour(-1)].tint}"></span>
      ${openCard(active, `<label class="page-control">
        <span class="page-label">Try a page <span class="figures">${figures(active)}</span></span>
        <input type="range" min="1" max="${books[active].total}" value="${pages[active]}" aria-label="Preview page for ${books[active].title}"
          aria-valuetext="Page ${pages[active]} of ${books[active].total}">
      </label>`)}
      <span class="deck-edge right" aria-hidden="true" style="--tint:${books[neighbour(1)].tint}"></span>`
  }

  function drawBooks() {
    if (reading === '1') stage.innerHTML = spine(-1) + openCard(active) + spine(1)
    if (reading === '2') stage.innerHTML = board()
    if (reading === '3') stage.innerHTML = deck()
  }

  shelf.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    const { step, feature } = button.dataset
    active = step ? neighbour(Number(step)) : Number(feature)
    const restoreFocus = document.activeElement === button && stage.contains(button)
    drawBooks()
    if (restoreFocus) stage.querySelector(step ? `[data-step="${step}"]` : `[data-feature="${feature}"]`).focus({ preventScroll: true })
    say(`<b>${reading === '2' ? 'Featured' : 'Preview'}: ${books[active].title}</b>`)
  })
  shelf.addEventListener('input', ({ target }) => {
    if (target.type !== 'range') return
    pages[active] = Number(target.value)
    target.setAttribute('aria-valuetext', `Page ${pages[active]} of ${books[active].total}`)
    shelf.querySelector('.page-label .figures').textContent = figures(active)
  })

  bind(key => {
    stage.dataset.layout = data.state.readingLayout
    stage.dataset.titles = data.state.titles
    stage.dataset.glass = data.state.glass
    if (!key || key === 'reset') {
      active = 0
      pages = books.map(book => book.page)
      drawBooks()
    }
  })
}
