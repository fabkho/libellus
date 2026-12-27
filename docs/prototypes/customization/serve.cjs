// Expose only the Customization mock files and local fonts, never the workspace. Loopback only.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const host = process.argv[2] || '127.0.0.1'
const port = Number(process.argv[3] || 41863)
if (!require('node:net').isIPv4(host) || host === '0.0.0.0') throw new Error('Provide one local IPv4 address')
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', woff: 'font/woff' }
const files = new Map([['/', 'index.html'], ['/index.html', 'index.html']])
for (const name of ['base.css', 'tokens.css', '1.css', '2.css', '3.css', 'fixture.js', '1.js', '2.js', '3.js', 'mock.js']) files.set('/' + name, name)
for (const font of ['geist', 'geist-mono', 'newsreader']) {
  for (const weight of [300, 400, 500]) {
    const base = `/web/node_modules/@fontsource/${font}`
    const name = `latin-${weight}`
    for (const file of [`${name}.css`, `files/${font}-${name}-normal.woff2`, `files/${font}-${name}-normal.woff`]) {
      files.set(`${base}/${file}`, `../../..${base}/${file}`)
    }
  }
}
http.createServer((req, res) => {
  const file = files.get(req.url.split('?')[0])
  if (!file) return res.writeHead(404).end()
  fs.readFile(path.join(__dirname, file), (error, data) => {
    if (error) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': types[file.split('.').pop()], 'Cache-Control': 'no-store' }).end(data)
  })
}).listen(port, host, () => console.log(`http://${host}:${port}/?idea=1`))
