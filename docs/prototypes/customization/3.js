window.Mocks = window.Mocks || {}
window.Mocks['3'] = function (root, data, say) {
  const { header, section, palette, reset, bind } = mockControls(root, data, say)
  root.innerHTML = `
    ${header()}
    ${palette(true)}
    ${section('theme')}
    ${section('glass')}
    ${section('readingLayout')}
    ${section('titles')}
    ${reset}`
  bind()
}
