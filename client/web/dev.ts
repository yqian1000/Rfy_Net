import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

import { spawn } from 'node:child_process'
import { apiFor, webPort } from '../public/config.ts'
import images from '../public/card-images.ts'

import { build } from 'vite'
import { fileURLToPath } from 'node:url'
await build({ root: fileURLToPath(new URL('../', import.meta.url)), logLevel: 'error' })
const demo = process.argv.includes('--local-demo')
const port = process.argv.includes('--phone-test')
  ? 5492
  : demo
    ? process.argv.includes('--desktop')
      ? 5390
      : 5290
    : webPort
const origin = 'http://localhost:' + port
const apiOrigin = new URL(apiFor(origin)).origin
const files = new Map([
  ['/bg_bar_sp.png', 'image/png'],
  ['/bg_circle_sp.png', 'image/png'],
  ['/logo_sp.png', 'image/png'],
  ['/back-sky-reference.png', 'image/png'],
  ['/back-rose.png', 'image/png'],
  ['/theme.css', 'text/css'],
  ['/playmat.svg', 'image/svg+xml'],
  ['/arena.css', 'text/css'],
  ['/', 'text/html'],
  ['/index.html', 'text/html'],
  ['/style.css', 'text/css'],
  ['/app.js', 'text/javascript'],
  ['/card-images.js', 'text/javascript'],
])
for (const path of Object.values(images)) files.set(path, 'image/png')
const server = createServer(async (req, res) => {
  const path = req.url!.split('?')[0]
  if (req.method !== 'GET' || !files.has(path)) {
    res.writeHead(404)
    return res.end()
  }
  try {
    const file = new URL(
      (['/', '/index.html', '/app.js', '/card-images.js'].includes(path) ? '../dist' : '../public') +
        (path === '/' ? '/index.html' : path),
      import.meta.url,
    )
    const bytes = await readFile(file)
    res.writeHead(200, {
      'Content-Type': path.endsWith('.png') ? 'image/png' : files.get(path) + '; charset=utf-8',
      'Cache-Control': path.endsWith('.png') ? 'public, max-age=86400' : 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; connect-src 'self' " +
        apiOrigin +
        ' ' +
        apiOrigin.replace(/^http/, 'ws') +
        "; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    })
    res.end(bytes)
  } catch {
    res.writeHead(500)
    res.end()
  }
})
export const listening = new Promise<void>((resolve) =>
  server.listen(port, '127.0.0.1', () => {
    console.log('RFY Web http://localhost:' + port)
    if (process.platform === 'win32' && process.argv.includes('--open')) {
      spawn('explorer.exe', [origin + '/'], { windowsHide: true }).unref()
    }
    resolve()
  }),
)
