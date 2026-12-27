window.Mocks = window.Mocks || {}
window.Mocks['1'] = function (root, data, say) {
  const fields = {
    theme: {
      label: 'Theme',
      choices: ['system', 'light', 'dark'],
      icon: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" stroke="none"/>',
      note: 'The mock stays dark.',
    },
    glass: {
      label: 'Glass',
      choices: ['strong', 'medium', 'off'],
      icon: '<path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
      note: 'Changes the translucency of navigation controls.',
    },
    readingLayout: {
      label: 'Reading cards',
      choices: ['list', 'accordion', 'depth'],
      icon: '<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14"/>',
      note: 'Changes how current reads appear on Home.',
    },
  }

  function row(key) {
    const { label, choices, icon } = fields[key]
    const options = data?.options?.[key]
    return `
      <div class="ui-row">
        <span class="lead" aria-hidden="true"><svg viewBox="0 0 24 24">${icon}</svg></span>
        <span class="label" id="label-${key}">${label}</span>
        <div class="seg" role="radiogroup" aria-labelledby="label-${key}" data-key="${key}" style="--n:${choices.length}; --i:0">
          <span class="seg-ind" aria-hidden="true"></span>
          ${choices.map(value => {
            const option = options?.find(item => item?.value === value)
            const text = option?.label ?? value[0].toUpperCase() + value.slice(1)
            return `<button type="button" class="seg-opt" role="radio" value="${value}">${text}</button>`
          }).join('')}
        </div>
      </div>`
  }

  root.innerHTML = `
    <div class="topbar">
      <button type="button" class="round" aria-label="Back to Settings">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>
      </button>
    </div>
    <h1 class="large-title">Customization</h1>
    <p class="intro">Appearance and reading cards, kept on this device.</p>
    <section class="section">
      <h2 class="eyebrow">Appearance</h2>
      <div class="rowgroup">${row('theme')}${row('glass')}</div>
    </section>
    <section class="section">
      <h2 class="eyebrow">Home</h2>
      <div class="rowgroup">${row('readingLayout')}</div>
    </section>
    <button type="button" class="reset">Reset to defaults</button>`

  function select(group, value) {
    const buttons = [...group.querySelectorAll('.seg-opt')]
    const index = Math.max(0, buttons.findIndex(button => button.value === value))
    group.style.setProperty('--i', index)
    buttons.forEach((button, i) => {
      button.setAttribute('aria-checked', String(i === index))
      button.tabIndex = i === index ? 0 : -1
    })
  }

  const groups = root.querySelectorAll('.seg')
  groups.forEach(group => {
    const key = group.dataset.key
    const field = fields[key]
    select(group, data?.state?.[key] ?? data?.defaults?.[key])
    const buttons = group.querySelectorAll('.seg-opt')
    buttons.forEach((button, index) => {
      button.onclick = () => {
        select(group, button.value)
        say(`<b>${field.label}: ${button.textContent}</b> — ${field.note}`)
      }
      button.onkeydown = event => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
        if (!step) return
        event.preventDefault()
        const next = buttons[(index + step + buttons.length) % buttons.length]
        next.focus()
        next.click()
      }
    })
  })
  root.querySelector('.reset').onclick = () => {
    groups.forEach(group => select(group, data?.defaults?.[group.dataset.key]))
    say('<b>Reset to defaults</b> — Theme: System · Glass: Strong · Reading cards: List.')
  }
  root.querySelector('.round').onclick = () => say('<b>Back</b> — Returns to Settings in the app.')
}
