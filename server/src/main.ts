import './runtime-log.ts'
import { attachRooms, rooms } from './rooms.ts'
import { createServer } from 'node:http'
import { nickname } from './profile.ts'
import { BanError, banNotice, hash, db } from './store.ts'
import { decks, readBody } from './decks.ts'
import { admin, adminConfigUsed, adminEnabled } from './admin.ts'
import { authLimit, emailAuth, emailRecovery, mailEnabled } from './email.ts'
import { siteStatus, supportRequest, supportStatus } from './community.ts'
import { current, demo, lifetime, login, logout, token } from './store.ts'
import { authorize, callback, enabled, origin, webOrigin } from './oauth.ts'
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const adminRoot = fileURLToPath(new URL('../../admin/', import.meta.url))
const adminDist = fileURLToPath(new URL('../../admin/dist/', import.meta.url))
const adminTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
function adminStale() {
  const index = adminDist + 'index.html'
  if (!existsSync(index)) return true
  const built = statSync(index).mtimeMs
  return ['index.html', 'vite.config.ts', 'src/main.tsx', 'public/admin.css'].some((file) => {
    const path = adminRoot + file
    return existsSync(path) && statSync(path).mtimeMs > built
  })
}
function buildAdmin() {
  if (!adminEnabled() || process.env.RFY_ADMIN_BUILD === '0' || !adminStale()) return
  const vite = fileURLToPath(new URL('../../node_modules/vite/bin/vite.js', import.meta.url))
  if (!existsSync(vite)) {
    console.error('开发者后台未构建：缺少 Vite')
    return
  }
  const built = spawnSync(process.execPath, [vite, 'build'], {
    cwd: adminRoot,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  if (built.status !== 0) console.error('开发者后台构建失败')
}
async function serveAdmin(pathname: string, res: import('node:http').ServerResponse) {
  if (!adminEnabled()) return false
  if (pathname === '/admin') {
    res.writeHead(302, { Location: '/admin/' })
    res.end()
    return true
  }
  if (!pathname.startsWith('/admin/')) return false
  const rel = pathname === '/admin/' ? 'index.html' : pathname.slice('/admin/'.length)
  if (!rel || rel.includes('..') || rel.includes('\\')) {
    res.writeHead(404)
    res.end()
    return true
  }
  const type = adminTypes[extname(rel)]
  if (!type) {
    res.writeHead(404)
    res.end()
    return true
  }
  try {
    const bytes = await readFile(adminDist + rel)
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' })
    res.end(bytes)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('开发者后台尚未构建')
  }
  return true
}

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
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
    })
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
    if (get && (await serveAdmin(pathname, res))) return
    res.setHeader('Vary', 'Origin')
    const fromWeb = req.headers.origin === webOrigin
    const fromAdmin = req.headers.origin === origin.origin
    if (fromWeb) {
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
    if (!get && !fromWeb && !fromAdmin) return json(403, { error: 'origin' })
    const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')))
    const session = cookies[prefix + 'session'] || ''
    const proxyAddress = process.env.RFY_TRUST_PROXY === '1' && req.socket.remoteAddress === '127.0.0.1'
      ? req.headers['x-real-ip'] : undefined
    const ip = typeof proxyAddress === 'string' && proxyAddress.length < 64 ? proxyAddress : req.socket.remoteAddress
    if (/^\/api\/admin(\/|$)/.test(pathname))
      return await admin(req, new URL(req.url!, origin), cookies[prefix + 'admin'] || '', json, setCookie)
    if (get && pathname === '/api/site') return json(200, siteStatus())
    if (req.method === 'POST' && pathname === '/api/support') {
      const input = (await readBody(req)) as Record<string, unknown> | null
      const uid = current(session)?.uid
      if (!uid && input?.kind !== 'appeal') return json(401, { error: '请重新登录' })
      if (!authLimit('support:' + (uid ?? ip), 8, 900)) return json(429, { error: '请稍后再试' })
      const result = supportRequest(input, uid)
      return result ? json(201, result) : json(400, { error: '请检查内容、联系方式和对局信息' })
    }
    if (req.method === 'POST' && pathname === '/api/support/status') {
      if (!authLimit('support-status:' + ip, 30, 60)) return json(429, { error: '请稍后再试' })
      const body = await readBody(req)
      const result = typeof body?.receipt === 'string' && body.receipt.length <= 128 && supportStatus(body.receipt.trim())
      return result ? json(200, result) : json(404, { error: '工单查询码无效' })
    }
    if (/^\/api\/(rooms|matches)(\/|$)/.test(pathname)) {
      const connection = new AbortController()
      res.once('close', () => connection.abort())
      return await rooms(req, new URL(req.url!, origin), session, json, connection.signal)
    }
    if (/^\/api\/(series|cards|attributes|decks)(\/|$)/.test(pathname))
      return await decks(req, new URL(req.url!, origin), current(session)?.uid, json)
    if (req.method === 'PUT' && pathname === '/api/profile') {
      if (!current(session)) return json(401, { error: '请重新登录' })
      const data = (await readBody(req)) as Record<string, unknown> | null
      const name = nickname(data?.username)
      const avatar = data?.avatar
      if (!name) return json(400, { error: '昵称含敏感词或格式不符，请换一个昵称。' })
      if (
        typeof avatar !== 'string' ||
        !['', '🐱', '🐶', '🐰', '🦊', '🐼', '🐧', '🐯', '🐸'].includes(avatar)
      )
        return json(400, { error: '请选择有效头像' })
      const user = current(session)
      if (!user) return json(401, { error: '请重新登录' })
      db.prepare('UPDATE users SET username=?, avatar=?, rev=rev+1 WHERE uid=?').run(name, avatar, user.uid)
      return json(200, { ok: true })
    }
    if (get && pathname === '/api/auth/me') {
      const user = current(session) ?? null
      const ban = !user && session ? banNotice(session) : undefined
      if (session && !user && !ban) setCookie('session', '', 0)
      return json(200, { user, providers, ban, expired: !!session && !user, emailVerification: mailEnabled() })
    }
    if (req.method === 'DELETE' && pathname === '/api/auth/session') {
      logout(session)
      setCookie('session', '', 0)
      setCookie('flow', '', 0)
      res.writeHead(204)
      return res.end()
    }
    const emailAction = pathname.match(/^\/api\/auth\/(verify-request|verify|reset-request|reset)$/)?.[1]
    if (req.method === 'POST' && emailAction) {
      if (!authLimit('recovery:' + ip, 20, 900)) return json(429, { error: 'busy' })
      const { status, ...result } = await emailRecovery(req, emailAction)
      return json(status, result)
    }
    if (req.method === 'POST' && ['/api/auth/register', '/api/auth/login'].includes(pathname)) {
      const register = pathname === '/api/auth/register'
      if (register && process.env.RFY_REGISTRATION === 'off') return json(403, { error: 'registration_closed' })
      if (register && process.env.NODE_ENV === 'production' && !mailEnabled())
        return json(503, { error: 'registration_closed' })
      if (!authLimit(pathname + ':' + ip, register ? 12 : 30, 60)) return json(429, { error: 'busy' })
      const result = await emailAuth(req, pathname === '/api/auth/register', session)
      if (result.error) return json(result.status, { error: result.error, ban: result.ban })
      if (result.verification) return json(200, { ok: true, verification: true })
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
      try {
        setCookie('session', login('local', 'demo', '体验玩家', session)!, lifetime)
      } catch (error) {
        if (error instanceof BanError) return json(403, { error: 'banned', ban: error.ban })
        throw error
      }
      return json(200, { location: webOrigin + '/' })
    }
    const match = pathname.match(/^\/api\/auth\/(google|discord)\/(start|callback)$/)
    if (!match) return json(404, { error: 'not_found' })
    const [, name, step] = match
    if (!enabled[name]) return get ? redirect('/?error=unavailable') : json(503, { error: 'unavailable' })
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
      try {
        setCookie(
          'session',
          login(name, result.subject!, nickname(result.username) ?? '玩家', session)!,
          lifetime,
        )
      } catch (error) {
        if (error instanceof BanError) {
          const notice = token()
          db.prepare('INSERT INTO ban_notices VALUES(?,?,unixepoch()+120)').run(hash(notice), error.uid)
          setCookie('session', notice, 120)
          return redirect('/?error=banned')
        }
        throw error
      }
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
buildAdmin()
export const listening = new Promise<void>((resolve) =>
  server.listen(Number(demo ? origin.port : process.env.PORT || origin.port || 5180), '127.0.0.1', () => {
    console.log('RFY Net', origin.origin, providers)
    if (adminEnabled()) {
      console.log('开发者后台', origin.origin + '/admin/')
      if (adminConfigUsed()) console.log('开发者后台账号来自配置文件')
      else if (demo && !process.env.RFY_ADMINS?.trim()) console.log('开发者后台登录 admin / rfy-admin')
    }
    resolve()
  }),
)
