window.Mocks = window.Mocks || {};
window.Mocks['3'] = function (root, data, say) {
  if (!root) return

  const groups = {
    readingLayout: ['Reading cards', ['list', 'accordion', 'depth']],
    theme: ['Theme', ['system', 'light', 'dark']],
    glass: ['Glass', ['strong', 'medium', 'off']],
  }
  const defaults = { readingLayout: 'list', theme: 'system', glass: 'strong', ...data?.defaults }
  const state = { ...defaults, ...data?.state }
  const colors = ['#df8253', '#6aaed1', '#8382aa'].map((fallback, i) => data?.books?.[i]?.tint || fallback)
  const icon = body => `<svg class="mark" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`
  const marks = {
    system: '<circle cx="12" cy="12" r="9"/><path fill="currentColor" d="M12 3a9 9 0 0 0 0 18Z"/>',
    light: '<circle cx="12" cy="12" r="4.5"/><path d="M12 1.5V4m0 16v2.5M1.5 12H4m16 0h2.5M4.6 4.6l1.8 1.8m11.2 11.2 1.8 1.8m0-14.8-1.8 1.8M6.4 17.6l-1.8 1.8"/>',
    dark: '<path d="M20.9 14.1A9.1 9.1 0 0 1 9.9 3.1a9.1 9.1 0 1 0 11 11Z"/>',
    'Home sections': '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/>',
    Motion: '<circle cx="15" cy="12" r="6.5"/><path d="M2 12h3m-1-5h2.5M4 17h2.5"/>',
    Density: '<path d="M3 4h18M3 9h18M3 15h18M3 20h18"/>',
  }

  // The same three books appear as rows, an open card with two spines, or a receding carousel.
  const cover = (i, x, y, w, h) => `
    <svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 20 30" preserveAspectRatio="none">
      <rect width="20" height="30" rx="2" fill="${colors[i]}"/>
      <circle cx="13" cy="11" r="5" fill="#fff4de" opacity=".8"/>
      <path d="M0 22 11 12 20 19V30H0Z" fill="#211923" opacity=".52"/>
      <path d="M2 0v30" stroke="#000" opacity=".25"/>
    </svg>`
  const layouts = {
    list: colors.map((color, i) => `
      <g transform="translate(7 ${2 + 22 * i})">
        <rect width="74" height="19" rx="4" fill="#39332d"/>
        ${cover(i, 4, 2, 10, 15)}
        <rect x="19" y="5" width="${[33, 41, 28][i]}" height="3" rx="1.5" fill="#e6dfd4"/>
        <path d="M20 13h46" stroke="#625b53" stroke-width="2" stroke-linecap="round"/>
        <path d="M20 13h${[19, 30, 8][i]}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
      </g>`).join(''),
    accordion: `
      <rect x="3" y="7" width="54" height="54" rx="6" fill="#39332d"/>
      ${cover(0, 8, 14, 19, 29)}
      <path d="M33 21h17m-17 6h12" stroke="#e6dfd4" stroke-width="3" stroke-linecap="round"/>
      <path d="M9 51h42" stroke="#625b53" stroke-width="3" stroke-linecap="round"/>
      <path d="M9 51h18" stroke="${colors[0]}" stroke-width="3" stroke-linecap="round"/>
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
    if (key === 'theme') return icon(marks[value])
    return `<span class="sample ${value}" aria-hidden="true"></span>`
  }

  function section([key, [title, values]]) {
    const options = data?.options?.[key]
    return `<section class="section">
      <h2 class="eyebrow" id="${key}">${title}</h2>
      <div class="tiles" role="radiogroup" aria-labelledby="${key}">
        ${values.map(value => {
          const label = options?.find(item => item?.value === value)?.label || value[0].toUpperCase() + value.slice(1)
          return `<label class="tile">
            <input type="radio" name="${key}" value="${value}" ${state[key] === value ? 'checked' : ''}>
            ${preview(key, value)}
            <span>${label}</span>
            <span class="tick">${icon('<path d="m5 12 5 5 9-10"/>')}</span>
          </label>`
        }).join('')}
      </div>
    </section>`
  }

  root.innerHTML = `
    <div class="topbar"><button class="round" aria-label="Back">${icon('<path d="m15 5-7 7 7 7"/>')}</button></div>
    <h1 class="large-title">Customization</h1>
    <p class="intro">Appearance and reading cards, kept on this device.</p>
    ${Object.entries(groups).map(section).join('')}
    <section class="section">
      <h2 class="eyebrow">Coming later</h2>
      <div class="tiles">
        ${['Home sections', 'Motion', 'Density'].map(label => `
          <button type="button" class="tile" disabled>${icon(marks[label])}${label}<span class="badge">Future</span></button>`).join('')}
      </div>
    </section>
    <button class="reset" type="button">${icon('<path d="M4 4v6h6M4 10a8.5 8.5 0 1 1 1 7"/>')}Reset to defaults</button>`

  const radios = root.querySelectorAll('input[type="radio"]')
  radios.forEach(input => input.addEventListener('click', () => {
    const label = input.parentElement.textContent.trim()
    say?.(`${groups[input.name][0]}: <b>${label}</b>.${input.name === 'theme' ? ' The mock stays dark.' : ''}`)
  }))
  root.querySelector('.reset').addEventListener('click', () => {
    radios.forEach(input => { input.checked = defaults[input.name] === input.value })
    say?.('Customization reset to defaults.')
  })
  root.querySelector('.round').addEventListener('click', () => say?.('Back to Settings in the app.'))
}
