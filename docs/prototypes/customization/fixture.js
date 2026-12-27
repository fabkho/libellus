// Invented fixture data shared by the three Customization round-1 ideas. No real member, book or setting.
window.MOCK = {
  member: { name: 'Jules', initials: 'JL', email: 'jules@example.com' },
  books: [
    { title: 'Nightfall', author: 'Mara Lowe', page: 126, total: 300, tint: '#df8253', design: 0 },
    { title: 'Soundings', author: 'Theo Hart', page: 218, total: 328, tint: '#6aaed1', design: 1 },
    { title: 'Paper Moon', author: 'Ray Arden', page: 52, total: 288, tint: '#8382aa', design: 3 },
  ],
  defaults: { theme: 'dark', glass: 'strong', readingLayout: 'accordion', accent: '#efb768', progress: 'percent', titles: 'serif' },
  labels: { theme: 'Dark mode', glass: 'Glass', readingLayout: 'Reading cards', accent: 'Accent colour', progress: 'Progress', titles: 'Book titles' },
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
    progress: [
      { value: 'percent', label: 'Percent' },
      { value: 'pages', label: 'Pages' },
    ],
    titles: [
      { value: 'serif', label: 'Serif' },
      { value: 'sans', label: 'Sans' },
    ],
  },
}
window.MOCK.state = { ...window.MOCK.defaults }
