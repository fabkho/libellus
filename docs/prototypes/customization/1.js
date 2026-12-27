window.Mocks = window.Mocks || {}
window.Mocks['1'] = function (root, data, say) {
  const { header, section, palette, reset, bind } = mockControls(root, data, say)
  root.innerHTML = `
    ${header()}
    ${section('theme')}
    ${palette()}
    ${section('glass')}
    ${section('readingLayout')}
    ${section('titles')}
    ${reset}`
  bind()
}
