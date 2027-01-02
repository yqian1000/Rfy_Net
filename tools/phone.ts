import { createServer, request, type IncomingMessage } from 'node:http'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'

const local = '127.0.0.1'
const gate = 5490
const api = 5491
const web = 5492
const key = randomBytes(24).toString('base64url')
const cookie = '__Host-rfy_phone=' + key
const tunnel = spawn(
  process.env.CLOUDFLARED || 'cloudflared',
  ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', 'http://' + local + ':' + gate],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
)
process.on('exit', () => tunnel.kill())
process.on('SIGINT', () => process.exit())
process.on('SIGTERM', () => process.exit())
tunnel.on('exit', () => process.exit(1))
const published = new Promise<string>((resolve, reject) => {
  tunnel.once('error', reject)
  createInterface({ input: tunnel.stderr }).on('line', (line) => {
    const address = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)
    if (address) resolve(address[0])
    if (line.includes(' ERR ')) console.error(line)
  })
})
const origin = await published
const host = new URL(origin).host
Object.assign(process.env, {
  NODE_ENV: 'test',
  RFY_TEST_DB: ':memory:',
  PORT: String(api),
  WEB_ORIGIN: origin,
  APP_ORIGIN: origin,
  RFY_ADMIN: 'off',
  RFY_REGISTRATION: 'on',
  RFY_MAIL_KEY: '',
  RFY_MAIL_FROM: '',
  GOOGLE_CLIENT_ID: '',
  DISCORD_CLIENT_ID: '',
})
process.argv.push('--phone-test')
await (
  await import('../client/web/dev.ts')
).listening
await (
  await import('../server/src/main.ts')
).listening

function allowed(req: IncomingMessage) {
  return req.headers.host === host && req.headers.cookie?.split(/;\s*/).includes(cookie)
}

const gateway = createServer((req, res) => {
  const path = req.url || '/'
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.headers.host === host && req.method === 'GET' && path === '/enter/' + key) {
    res.writeHead(303, {
      'Set-Cookie': cookie + '; Path=/; Secure; HttpOnly; SameSite=Lax',
      Location: '/',
    })
    return res.end()
  }
  if (!allowed(req) || !path.startsWith('/') || /^\/(api\/)?admin/i.test(path)) {
    res.writeHead(404)
    return res.end()
  }
  const backend = path.startsWith('/api/') || path.startsWith('/matchmake/')
  const upstream = request(
    {
      hostname: local,
      port: backend ? api : web,
      path,
      method: req.method,
      headers: { ...req.headers, host, connection: 'close' },
    },
    (reply) => {
      res.writeHead(reply.statusCode || 502, {
        ...reply.headers,
        'cache-control': backend ? 'no-store' : 'private, max-age=60',
        ...(!backend && {
          'content-security-policy':
            "default-src 'self'; connect-src 'self' wss://" +
            host +
            "; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        }),
      })
      reply.pipe(res)
    },
  )
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502)
    res.end()
  })
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
})
gateway.on('upgrade', (req, socket, head) => {
  if (!allowed(req) || req.headers.origin !== origin || req.headers.upgrade?.toLowerCase() !== 'websocket')
    return socket.destroy()
  const upstream = request({ hostname: local, port: api, path: req.url, headers: req.headers })
  upstream.on('upgrade', (reply, peer, initial) => {
    const headers = ['HTTP/1.1 101 Switching Protocols']
    for (let i = 0; i < reply.rawHeaders.length; i += 2)
      headers.push(reply.rawHeaders[i] + ': ' + reply.rawHeaders[i + 1])
    socket.write(headers.join('\r\n') + '\r\n\r\n')
    if (head.length) peer.write(head)
    if (initial.length) socket.write(initial)
    peer.on('error', () => socket.destroy())
    socket.on('close', () => peer.destroy())
    peer.on('close', () => socket.destroy())
    peer.pipe(socket).pipe(peer)
  })
  socket.on('error', () => upstream.destroy())
  upstream.on('error', () => socket.destroy())
  upstream.on('response', (reply) => {
    reply.resume()
    socket.destroy()
  })
  upstream.end()
})
gateway.listen(gate, local)
await once(gateway, 'listening')
console.log(origin + '/enter/' + key)
