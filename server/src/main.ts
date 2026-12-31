import { attachRooms, rooms } from './rooms.ts'
import { createServer } from 'node:http'
import { decks } from './decks.ts'
import { practice } from './practice.js'
import { emailAuth } from './email.ts'
import { current, demo, lifetime, login, logout, token } from './store.ts'
import { authorize, callback, enabled, origin, webOrigin } from './oauth.ts'

const secure = origin.protocol === 'https:'
const prefix = demo ? 'rfy_demo_' : secure ? '__Host-rfy_' : 'rfy_'
const providers = demo ? { local: true } : enabled
const attempts = new Map()
setInterval(() => attempts.clear(), 60000).unref()

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  )
  function json(status: number, data: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  function redirect(location: string) {
    res.writeHead(303, { Location: webOrigin + location })
    res.end()
  }
  function setCookie(key: string, value: string, age: number) {
    res.appendHeader(
      'Set-Cookie',
      prefix +
        key +
        '=' +
        value +
        '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
        age +
        (secure ? '; Secure' : ''),
    )
  }
  try {
    if (req.headers.host !== origin.host) return json(400, { error: '请使用 ' + origin.origin })
    const { pathname, searchParams } = new URL(req.url!, origin)
    const get = req.method === 'GET'
    res.setHeader('Vary', 'Origin')
    if (req.headers.origin === webOrigin) {
      res.setHeader('Access-Control-Allow-Origin', webOrigin)
      res.setHeader('Access-Control-Allow-Credentials', 'true')
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
          'Access-Control-Allow-Headers': 'Content-Type',
        })
        return res.end()
      }
    }
    if (!get && req.headers.origin !== webOrigin) return json(403, { error: 'origin' })
    const cookies = Object.fromEntries(
      (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')),
    )
    const session = cookies[prefix + 'session'] || ''
    if (/^\/api\/(rooms|matches)(\/|$)/.test(pathname))
      return await rooms(req, new URL(req.url!, origin), session, json)
    if (pathname === '/api/practice') return await practice(req, current(session)?.uid, json)
    if (/^\/api\/(series|cards|attributes|decks)(\/|$)/.test(pathname))
      return await decks(req, new URL(req.url!, origin), current(session)?.uid, json)
    if (get && pathname === '/api/auth/me') {
      const user = current(session) ?? null
      if (session && !user) setCookie('session', '', 0)
      return json(200, { user, providers, expired: !!session && !user })
    }
    if (req.method === 'DELETE' && pathname === '/api/auth/session') {
      logout(session)
      setCookie('session', '', 0)
      setCookie('flow', '', 0)
      res.writeHead(204)
      return res.end()
    }
    if (req.method === 'POST' && ['/api/auth/register', '/api/auth/login'].includes(pathname)) {
      const key = 'email:' + req.socket.remoteAddress
      const count = (attempts.get(key) || 0) + 1
      attempts.set(key, count)
      if (count > 20) return json(429, { error: 'busy' })
      const result = await emailAuth(req, pathname === '/api/auth/register', session)
      if (result.error) return json(result.status, { error: result.error })
      setCookie('session', result.session!, lifetime)
      return json(200, { ok: true })
    }
    if (demo) {
      if (
        req.method !== 'POST' ||
        pathname !== '/api/auth/local/start' ||
        req.socket.remoteAddress !== '127.0.0.1'
      )
        return json(404, { error: 'not_found' })
      setCookie('session', login('local', 'demo', '体验玩家', session)!, lifetime)
      return json(200, { location: webOrigin + '/' })
    }
    const match = pathname.match(/^\/api\/auth\/(google|discord)\/(start|callback)$/)
    if (!match) return json(404, { error: 'not_found' })
    const [, name, step] = match
    if (!enabled[name])
      return get ? redirect('/?error=unavailable') : json(503, { error: 'unavailable' })
    if (step === 'start' && req.method === 'POST') {
      const ip = req.socket.remoteAddress
      const count = (attempts.get(ip) || 0) + 1
      attempts.set(ip, count)
      if (count > 30) return json(429, { error: 'busy' })
      const browser = token()
      const location = authorize(name, browser)
      setCookie('flow', browser, 600)
      return json(200, { location })
    }
    if (step === 'callback' && get) {
      const browser = cookies[prefix + 'flow']
      if (!browser) return redirect('/?error=expired')
      const result = await callback(name, browser, searchParams)
      if (result.error) return redirect('/?error=' + result.error)
      setCookie('flow', '', 0)
      setCookie('session', login(name, result.subject!, result.username, session)!, lifetime)
      return redirect('/')
    }
    return json(405, { error: 'method' })
  } catch (error) {
    console.error('请求失败', (error as NodeJS.ErrnoException).code || (error as Error).name)
    if (req.url!.includes('/callback')) return redirect('/?error=failed')
    return json(500, { error: 'server' })
  }
})
await attachRooms(server)
export const listening = new Promise<void>((resolve) =>
  server.listen(
    Number(demo ? origin.port : process.env.PORT || origin.port || 5180),
    '127.0.0.1',
    () => {
      console.log('RFY Net', origin.origin, providers)
      resolve()
    },
  ),
)
