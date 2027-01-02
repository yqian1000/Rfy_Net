import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

import { spawn } from 'node:child_process'
import { apiFor, webPort } from '../public/config.ts'
import images from '../public/card-images.ts'
import { cardWidths, webpPath } from './card-paths.ts'

import { build } from 'vite'
import { fileURLToPath } from 'node:url'
const phoneTest = process.argv.includes('--phone-test')
const output = new URL(phoneTest ? '../../artifacts/phone/dist/' : '../dist/', import.meta.url)
await build({
  root: fileURLToPath(new URL('../', import.meta.url)),
  logLevel: 'error',
  build: { outDir: fileURLToPath(output) },
})
const demo = process.argv.includes('--local-demo')
const indexBytes = await readFile(new URL('card-images.js', output))
const compressedIndex = gzipSync(indexBytes)
const indexTag = 'W/"' + createHash('sha256').update(indexBytes).digest('base64url') + '"'
const port = phoneTest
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
for (const path of Object.values(images)) {
  files.set(path, 'image/png')
  for (const width of cardWidths) files.set(webpPath(path, width), 'image/webp')
}
const server = createServer(async (req, res) => {
  const path = req.url!.split('?')[0]
  if (req.method !== 'GET' || !files.has(path)) {
    res.writeHead(404)
    return res.end()
  }
  try {
    const built = ['/', '/index.html', '/app.js', '/card-images.js'].includes(path)
    const webp = path.endsWith('.webp')
    const root = built ? output : new URL(webp ? '../../artifacts/webp/' : '../public/', import.meta.url)
    const file = new URL(path === '/' ? 'index.html' : path.slice(1), root)
    const index = path === '/card-images.js'
    const gzip = index && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding'] ?? '')
    const versioned = path.startsWith('/cards/') && /\?v=[a-z0-9]+-[a-z0-9]+$/.test(req.url!)
    if (index) {
      res.setHeader('Vary', 'Accept-Encoding')
      res.setHeader('ETag', indexTag)
      res.setHeader('Cache-Control', 'no-cache')
      if (req.headers['if-none-match'] === indexTag) {
        res.writeHead(304)
        return res.end()
      }
    }
    if (gzip) res.setHeader('Content-Encoding', 'gzip')
    const bytes = index ? (gzip ? compressedIndex : indexBytes) : await readFile(file)
    res.writeHead(200, {
      'Content-Type': files.get(path) + (webp || path.endsWith('.png') ? '' : '; charset=utf-8'),
      'Cache-Control': versioned ? 'public, max-age=31536000, immutable'
        : index ? 'no-cache' : path.endsWith('.png') ? 'public, max-age=86400' : 'no-store',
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
