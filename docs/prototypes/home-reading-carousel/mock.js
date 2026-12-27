const ideas = ['Accordion', 'Depth carousel', 'Card swap', 'Magnetic filmstrip', 'Tabbed folio']
const books = [
  { title: 'Nightfall', author: 'Mara Lowe', tint: '#df8253', page: 126, total: 300 },
  { title: 'Soundings', author: 'Theo Hart', tint: '#6aaed1', page: 218, total: 328 },
  { title: 'Wildwood', author: 'Iris Vale', tint: '#88b394', page: 52, total: 288 },
]
const later = [
  ['Paper Moon', 'Ray Arden', '#8382aa'], ['The Arch', 'Nora Frost', '#ba765e'],
  ['The Inlet', 'Ellis Dale', '#51948e'], ['Orchard', 'Kit Reed', '#b69e68'], ['Haze', 'Lin Stone', '#70879a'],
]

// Original miniature jackets. SVG keeps the same art legible at both shelf and picker sizes.
const art = [
  '<circle cx="53" cy="63" r="24" fill="#ffdc93"/><path fill="#763729" d="M0 80 37 61l45 25v37H0Z"/><path fill="#2a1e22" d="M0 94 82 66v57H0Z"/>',
  '<circle cx="41" cy="71" r="29" fill="#214363"/><path d="M42 35 18 76h24zm3 14v27h14Z" fill="#ffeed2"/><path fill="#123144" d="M0 79Q20 70 40 81T82 79v44H0Z"/>',
  '<circle cx="32" cy="62" r="19" fill="#ebe3bd"/><path d="M0 72 8 44l9 32 8-20 9 23 14-38 10 32 11-27 13 31v46H0Z" fill="#234439"/><path d="M0 80 10 60l9 30 16-21 7 11 15-24 10 19 15-10v58H0Z" fill="#182d29"/>',
  '<path fill="#492937" d="M9 123V65a32 32 0 0 1 64 0v58Z"/><path fill="#d08a68" d="M19 123V65a22 22 0 0 1 44 0v58Z"/><path fill="#382c3b" d="M29 123V65a12 12 0 0 1 24 0v58Z"/>',
]
function cover({ title, author, tint }, design, size = '') {
  return `<span class="cover ${size}" aria-hidden="true"><svg viewBox="0 0 82 123" style="background:${tint}">
    <path d="M0 0h82v123H0Z" opacity=".17"/>${art[design]}
    <g fill="none" stroke="#ffe2ad" opacity=".35" stroke-width=".45">
      ${Array.from({ length: 8 }, (_, j) => `<path d="M0 ${82 + j * 2}q23 -6 41 1t41 -2"/>`).join('')}
    </g>
    <g text-anchor="middle" fill="#fff7de"><text x="42" y="23" font-family="Newsreader, Georgia, serif" font-size="14" font-weight="500">${title.split(' and ')[0]}</text>
    <text x="42" y="113" font-family="Geist, sans-serif" font-size="5" letter-spacing="1">${author.toUpperCase()}</text></g>
  </svg></span>`
}

const $ = selector => document.querySelector(selector)
const gallery = $('.gallery')
const stage = $('.stage')
const shelf = later.map(([title, author, tint], i) => ({ title, author, tint, design: [0, 3, 1, 2, 0][i], page: 0, total: [242, 376, 192, 442, 280][i] }))
books.forEach((book, i) => { book.design = i })
let slots, picker

function render() {
  stage.replaceChildren()
  $('.picker').replaceChildren()
  $('#reading + span').textContent = books.length || ''
  $('.empty').hidden = !!books.length
  gallery.hidden = !books.length
  gallery.dataset.count = books.length
  books.forEach(addBook)
  slots = [...stage.children]
  picker = [...$('.picker').children]
}

function addBook(book, i) {
  const { title, author, tint, page, total, design } = book
  const percent = Math.round(page / total * 100) + '%'
  const attrs = `data-book="${i}" style="--i:${i};--tint:${tint};--at:${percent}"`
  $('.stage').insertAdjacentHTML('beforeend', `<div class="slot" ${attrs} ${title.length > 12 ? 'data-long' : ''}>
    <article class="card">
      <div class="amb"></div><div class="coverwrap">${cover(book, design, 'lg glow')}</div>
      <div class="col">
        <div class="title">${title}</div><span class="more" aria-hidden="true">•••</span>
        <div class="authrow"><span class="au">${author}</span></div>
        <div class="barwrap"><div class="marks figures"><span>${page}</span>${total}</div><div class="bar"><i></i></div></div>
        <div class="foot"><span class="pct figures">${percent}</span><button class="btn quiet" ${current > 2 ? 'disabled' : ''}>Update</button></div>
      </div>
    </article>
    <button class="spine"><span class="name">${title}</span><span class="figures">${percent}</span></button>
  </div>`)
  $('.picker').insertAdjacentHTML('beforeend', `<button ${attrs} aria-label="Show ${title}">${cover(book, design)}<span class="name">${title}</span></button>`)
}

// Keep the other first-round ideas available via their original links.
if (current > 2) {
  $('nav').innerHTML = ideas.map((name, i) => `<a href="?idea=${i + 1}" ${current === i + 1 ? 'aria-current="page"' : ''}>${i + 1}. ${name}</a>`).join('')
  $('.ticks').innerHTML = '<i></i>'.repeat(12)
  $('.shelf').innerHTML = shelf.map(book => cover(book, book.design, 'md')).join('')
  render()
  roundOne()
}

function roundOne() {
  let active, cleanup
  function show(index) {
    const next = (index + books.length) % books.length
    if (next === active) return
    clearTimeout(cleanup)
    gallery.dataset.dir = next === (active + 1) % books.length ? 1 : -1
    gallery.dataset.active = next
    slots.forEach((slot, i) => {
      slot.toggleAttribute('data-leaving', i === active)
      slot.dataset.pos = (i - next + 4) % 3 - 1
      slot.querySelector('.card').inert = i !== next
      slot.querySelector('.spine').inert = i === next
      picker[i].setAttribute('aria-pressed', i === next)
    })
    cleanup = setTimeout(() => gallery.querySelector('[data-leaving]')?.removeAttribute('data-leaving'), 800)
    active = next
    $('.gallery [role=status]').textContent = `${books[next].title}, ${next + 1} of ${books.length}`
  }
  show(0)

  let start, swiped, wheelTimer
  // Let vertical scrolling through. Give horizontal pulls a little resistance before the snap.
  gallery.onpointerdown = e => {
    if (!e.isPrimary) return
    swiped = false
    start = e
    e.target.setPointerCapture(e.pointerId)
  }
  gallery.onpointermove = e => {
    if (!start || !e.isPrimary) return
    const dx = e.clientX - start.clientX
    if (Math.abs(dx) < 6) return
    stage.style.transition = 'none'
    stage.style.translate = `${26 * Math.tanh(dx / 100)}px 0`
  }
  gallery.onpointercancel = gallery.onpointerup = e => {
    if (!start || !e.isPrimary) return
    const dx = e.clientX - start.clientX
    stage.style.transition = 'translate 380ms cubic-bezier(.2,.85,.3,1.15)'
    stage.style.translate = ''
    swiped = Math.abs(dx) > Math.max(28, Math.abs(e.clientY - start.clientY))
    if (swiped && e.type === 'pointerup') show(active - Math.sign(dx))
    start = null
  }
  gallery.onwheel = e => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    e.preventDefault()
    if (!wheelTimer && Math.abs(e.deltaX) > 3) show(active + Math.sign(e.deltaX))
    else if (!wheelTimer) return
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => { wheelTimer = null }, 160)
  }
  gallery.onclick = e => {
    const target = e.target.closest('[data-book]')
    if (!target || (swiped && e.detail)) return
    if (e.target.closest('.spine')) gallery.focus({ preventScroll: true })
    show(Number(target.dataset.book))
  }
  document.onkeydown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    show(active + (e.key === 'ArrowRight' ? 1 : -1))
    if (e.target.closest('.picker')) picker[active].focus()
  }
}
