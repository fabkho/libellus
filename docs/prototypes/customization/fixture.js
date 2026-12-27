// Invented fixture data shared by the three Customization round-1 ideas. No real member, book or setting.
window.MOCK = {
  member: { name: 'Jules', initials: 'JL', email: 'jules@example.com' },
  books: [
    { title: 'Nightfall', author: 'Mara Lowe', page: 126, total: 300, tint: '#df8253', design: 0 },
    { title: 'Soundings', author: 'Theo Hart', page: 218, total: 328, tint: '#6aaed1', design: 1 },
    { title: 'Paper Moon', author: 'Ray Arden', page: 52, total: 288, tint: '#8382aa', design: 3 },
  ],
  state: { theme: 'system', glass: 'strong', readingLayout: 'list' },
  defaults: { theme: 'system', glass: 'strong', readingLayout: 'list' },
  options: {
    theme: [
      { value: 'system', label: 'System' },
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ],
    glass: [
      { value: 'strong', label: 'Strong' },
      { value: 'medium', label: 'Medium' },
      { value: 'off', label: 'Off' },
    ],
    readingLayout: [
      { value: 'list', label: 'List' },
      { value: 'accordion', label: 'Accordion' },
      { value: 'depth', label: 'Depth' },
    ],
  },
}
