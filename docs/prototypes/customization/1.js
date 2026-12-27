window.Mocks = window.Mocks || {}
window.Mocks['1'] = function (root, data, say) {
  const { header, reset, darkMode, palette, row, progress, bind } = mockControls(root, data, say)
  root.innerHTML = `
    ${header()}
    <p class="intro">Appearance and Home settings for this device.</p>
    <section class="section">
      <h2 class="eyebrow">Appearance</h2>
      <div class="rowgroup">
        ${darkMode}
        ${row('glass', 'm2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5')}
        <div class="ui-row accent-row">
          <span class="label">${data.labels.accent}</span>
          ${palette}
        </div>
      </div>
    </section>
    <section class="section">
      <h2 class="eyebrow">Home</h2>
      <div class="rowgroup">
        ${row('readingLayout', 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14')}
        ${row('progress', 'M12 3a9 9 0 1 1-9 9M12 7v5l4 2M4 8l.1-.2M7 5l.2-.1', '<small class="example progress-example"></small>')}
        ${row('titles', 'M3 19 9 5l6 14M5 14h8m7 4v-7m0 1a3.8 3.8 0 1 0 0 5', `<small class="example">${data.books[0].title}</small>`)}
      </div>
    </section>
    ${reset}`

  bind(() => {
    root.querySelector('.progress-example').textContent = progress(data.books[0])
    root.dataset.titles = data.state.titles
  })
}
