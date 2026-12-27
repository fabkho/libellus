// Local sample library only. Switching layouts keeps the same book and page.
if (current <= 2) {
  const samples = [...books, ...shelf]
  const mount = carousel(edit)
  const dialog = $('dialog')
  const page = $('#page')
  const slider = $('#slider')
  const toast = $('.toast')
  let finished, dismiss
  const selected = () => Number(gallery.dataset.active || 0)

  function refresh(index) {
    mount(index)
    slots.forEach((slot, i) => {
      const book = books[i]
      if (book.page === book.total) {
        slot.querySelector('.pct').textContent = 'The end.'
        slot.querySelector('.pct').className = 'end'
        slot.querySelector('.btn').className = 'btn primary'
        slot.querySelector('.btn').textContent = 'Finish'
      }
    })
    $('.tally span').firstChild.textContent = `${12 + finished} `
    $('.ticks').innerHTML = '<i></i>'.repeat(12 + finished)
    $('.shelf').innerHTML = shelf.map((b, i) => `<button aria-label="Start ${b.title}" data-index="${i}">${cover(b, b.design, 'md')}</button>`).join('')
    $('.see').textContent = shelf.length ? `${shelf.length}` : ''
    $('.shelf').parentElement.hidden = !shelf.length
    $('.empty').textContent = shelf.length ? 'Nothing in progress. Start a book below.' : 'All done. Reset the samples to try again.'
  }
  function reset() {
    toast.hidden = true
    const count = Number($('#count').value)
    const library = structuredClone(samples)
    books.splice(0, books.length, ...library.slice(0, count))
    shelf.splice(0, shelf.length, ...library.slice(count))
    if (count === 6) {
      books[3].title = 'Paper Moon and the Sea of Stars'
      books[3].page = 11
      books[4].page = books[4].total - 1
      books[5].page = books[5].total
    }
    finished = 0
    layout(current, 0)
  }
  function layout(number, index = selected()) {
    current = number
    document.documentElement.dataset.idea = number
    for (const button of $('.switch').children) button.setAttribute('aria-pressed', Number(button.dataset.idea) === number)
    refresh(index)
  }
  const duration = $('#duration')
  const params = new URLSearchParams(location.search)
  const saved = Number(params.get('ms'))
  if (saved >= Number(duration.min) && saved <= Number(duration.max)) duration.value = saved
  function showDuration() {
    const ms = duration.valueAsNumber * ($('#slow').checked ? 2 : 1)
    $('.timing output').value = `${ms} ms`
    duration.setAttribute('aria-valuetext', `${ms} milliseconds`)
    for (const button of document.querySelectorAll('[data-adjust]')) {
      button.disabled = duration.value === (button.dataset.adjust < 0 ? duration.min : duration.max)
    }
  }
  function updateUrl() {
    params.set('idea', current)
    params.set('ms', duration.value)
    history.replaceState(null, '', `?${params}`)
  }
  duration.oninput = $('#slow').onchange = showDuration
  duration.onchange = updateUrl
  $('.timing').onclick = e => {
    if (!e.target.dataset.adjust) return
    duration.valueAsNumber += Number(e.target.dataset.adjust)
    showDuration()
    updateUrl()
  }
  showDuration()
  $('.tools').hidden = false
  $('.switch').onclick = e => {
    const number = Number(e.target.dataset.idea)
    if (!number || number === current) return
    layout(number)
    updateUrl()
  }
  $('#count').onchange = $('#reset').onclick = () => {
    reset()
    $('#settings').hidePopover()
  }

  function change(message, mutate) {
    const previous = structuredClone({ books, shelf, finished, index: selected() })
    refresh(mutate())
    toast.hidden = false
    $('.toast span').textContent = message
    clearTimeout(dismiss)
    dismiss = setTimeout(() => { toast.hidden = true }, 6500)
    $('.toast button').onclick = () => {
      books.splice(0, books.length, ...previous.books)
      shelf.splice(0, shelf.length, ...previous.shelf)
      finished = previous.finished
      toast.hidden = true
      refresh(previous.index)
    }
  }
  $('.shelf').onclick = e => {
    const button = e.target.closest('button')
    if (!button) return
    const i = Number(button.dataset.index)
    change(`Started ${shelf[i].title}`, () => {
      books.push(shelf.splice(i, 1)[0])
      gallery.scrollIntoView({ block: 'nearest' })
      return books.length - 1
    })
  }
  function edit(index) {
    const book = books[index]
    const finish = book.page === book.total
    $('#action').textContent = finish ? 'Finish this book?' : 'Update progress'
    $('#book-name').textContent = book.title
    $('.progress-inputs').hidden = finish
    $('.actions .primary').textContent = finish ? 'Finish' : 'Save'
    $('#total').textContent = book.total
    page.max = slider.max = book.total
    page.value = slider.value = book.page
    dialog.showModal()
    $('form').onsubmit = e => {
      e.preventDefault()
      dialog.close()
      if (finish) {
        change(`Finished ${book.title}`, () => {
          books.splice(index, 1)
          finished++
          return index
        })
      } else if (book.page !== page.valueAsNumber) {
        change(`${book.title} · page ${page.value}`, () => {
          book.page = page.valueAsNumber
          return index
        })
      }
    }
  }
  page.oninput = () => { slider.value = page.value || 0 }
  slider.oninput = () => { page.value = slider.value }
  $('.quick').onclick = e => {
    const step = e.target.dataset.step
    if (!step) return
    slider.value = step === 'end' ? slider.max : slider.valueAsNumber + Number(step)
    page.value = slider.value
  }
  $('#cancel').onclick = () => dialog.close()
  dialog.onclick = e => { if (e.target === dialog) dialog.close() }
  reset()
}
