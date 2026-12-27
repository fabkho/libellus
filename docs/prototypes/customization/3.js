window.Mocks = window.Mocks || {}
window.Mocks['3'] = function (root, data, say) {
  const { header, reset, darkMode, palette, progress, bind } = mockControls(root, data, say)
  const colors = data.books.map(book => book.tint)
  const cover = (i, x, y, w, h) => `
    <svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 20 30" preserveAspectRatio="none">
      <rect width="20" height="30" rx="2" fill="${colors[i]}"/>
      <circle cx="13" cy="11" r="5" fill="#fff4de" opacity=".8"/>
      <path d="M0 22 11 12 20 19V30H0Z" fill="#211923" opacity=".52"/>
      <path d="M2 0v30" stroke="#000" opacity=".25"/>
    </svg>`
  const layouts = {
    accordion: `
      <rect x="3" y="7" width="54" height="54" rx="6" fill="#39332d"/>
      ${cover(0, 8, 14, 19, 29)}
      <path d="M33 21h17m-17 6h12" stroke="#e6dfd4" stroke-width="3" stroke-linecap="round"/>
      <path d="M9 51h42" stroke="#625b53" stroke-width="3" stroke-linecap="round"/>
      <path d="M9 51h18" stroke="var(--color-accent)" stroke-width="3" stroke-linecap="round"/>
      ${[1, 2].map(i => `<g transform="translate(${47 + i * 14} 7)">
        <rect width="11" height="54" rx="4" fill="${colors[i]}" opacity=".72"/>
        <path d="M5.5 8v22m0 13v3" stroke="#fff4de" stroke-width="2" stroke-linecap="round"/>
      </g>`).join('')}`,
    depth: `
      <g opacity=".65">${cover(2, 4, 13, 26, 37)}${cover(1, 58, 13, 26, 37)}</g>
      <rect x="18" y="3" width="52" height="56" rx="6" fill="#39332d" stroke="#171512" stroke-width="2"/>
      ${cover(0, 31, 8, 26, 38)}
      <path d="M30 52h28" stroke="#e6dfd4" stroke-width="3" stroke-linecap="round"/>
      <circle cx="37" cy="65" r="1.6" fill="#706961"/><circle cx="44" cy="65" r="1.6" fill="#e6dfd4"/><circle cx="51" cy="65" r="1.6" fill="#706961"/>`,
  }

  function preview(key, value) {
    if (key === 'readingLayout') return `<svg class="layout-art" viewBox="0 0 88 68" aria-hidden="true">${layouts[value]}</svg>`
    if (key === 'progress') return `<span class="progress-example" aria-hidden="true">${progress(data.books[0], value)}</span>`
    if (key === 'titles') return `<span class="title-example ${value}" aria-hidden="true">${data.books[0].title}</span>`
    return `<span class="sample ${value}" aria-hidden="true"></span>`
  }

  function section(key) {
    return `<section class="section">
      <h2 class="eyebrow" id="${key}">${data.labels[key]}</h2>
      <div class="tiles" role="radiogroup" aria-labelledby="${key}">
        ${data.options[key].map(({ value, label }) => `
          <label class="tile">
            <input type="radio" name="${key}" value="${value}">
            ${preview(key, value)}
            <span>${label}</span>
            <svg class="tick" aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>
          </label>`).join('')}
      </div>
    </section>`
  }

  root.innerHTML = `
    ${header(darkMode)}
    <section class="section">
      <h2 class="eyebrow">${data.labels.accent}</h2>
      ${palette}
    </section>
    ${section('glass')}
    ${section('readingLayout')}
    ${section('progress')}
    ${section('titles')}
    ${reset}`
  bind()
}
