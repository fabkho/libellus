// Expose only the mock and its styles/fonts, never the workspace. Loopback by default.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const host = process.argv[2] || '127.0.0.1'
if (!require('node:net').isIPv4(host) || host === '0.0.0.0') throw new Error('Provide one local IPv4 address')
const port = 41863
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', woff: 'font/woff' }
const files = new Map([['/', 'index.html']])
for (const name of ['index.html', 'home.css', 'mock.js', 'motion.js', 'session.js', '1.css', '2.css', '3.css', '4.css', '5.css']) files.set('/' + name, name)
for (const name of ['tokens.css', 'card.css']) files.set('/home-card/' + name, '../home-card/' + name)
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
}).listen(port, host, () => console.log(`http://${host}:${port}/`))
