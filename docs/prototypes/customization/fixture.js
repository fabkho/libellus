// Invented fixture data shared by the three Customization round-1 ideas. No real member, book or setting.
window.MOCK = {
  books: [
    { title: 'Nightfall', author: 'Mara Lowe', page: 126, total: 300, tint: '#df8253' },
    { title: 'Soundings', author: 'Theo Hart', page: 218, total: 328, tint: '#6aaed1' },
    { title: 'Paper Moon', author: 'Ray Arden', page: 52, total: 288, tint: '#8382aa' },
  ],
  defaults: { theme: 'dark', glass: 'strong', readingLayout: 'accordion', accent: '#efb768', titles: 'serif' },
  labels: { theme: 'Theme', glass: 'Glass', readingLayout: 'Reading cards', accent: 'Accent colour', titles: 'Book titles' },
  options: {
    theme: [
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ],
    glass: [
      { value: 'strong', label: 'Strong' },
      { value: 'medium', label: 'Medium' },
      { value: 'off', label: 'Off' },
    ],
    readingLayout: [
      { value: 'accordion', label: 'Accordion' },
      { value: 'depth', label: 'Depth' },
    ],
    accent: [
      { value: '#efb768', label: 'Lamp' },
      { value: '#9cc58a', label: 'Sage' },
      { value: '#8fb8e8', label: 'Sky' },
      { value: '#bc9dea', label: 'Iris' },
      { value: '#ef9fae', label: 'Rose' },
    ],
    titles: [
      { value: 'serif', label: 'Serif' },
      { value: 'sans', label: 'Sans' },
    ],
  },
}
window.MOCK.state = { ...window.MOCK.defaults }
