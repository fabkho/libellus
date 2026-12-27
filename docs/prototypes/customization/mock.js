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

const root = document.getElementById('app')
const mocks = window.Mocks
if (idea === '1' && mocks) mocks['1'](root, window.MOCK, say)
else if (idea === '2' && mocks) mocks['2'](root, window.MOCK, say)
else if (idea === '3' && mocks) mocks['3'](root, window.MOCK, say)
else if (root) root.innerHTML = '<p class="intro" style="padding-top:40px">Mock not loaded.</p>'
