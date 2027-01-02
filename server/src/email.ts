import { nickname } from './profile.ts'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

import { accountOpen, BanError, credentials, db, hash, loginEmail, registerEmail, token } from './store.ts'
import { webOrigin } from './oauth.ts'

db.exec(`
CREATE TABLE IF NOT EXISTS email_links (
 digest TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
 purpose TEXT NOT NULL, expires INTEGER NOT NULL, UNIQUE(uid,purpose)
) STRICT;
CREATE TABLE IF NOT EXISTS auth_limits (
 key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
) STRICT;`)

export function authLimit(key: string, max: number, seconds: number) {
  db.prepare('DELETE FROM auth_limits WHERE expires<=unixepoch()').run()
  const row = db.prepare(`INSERT INTO auth_limits VALUES(?,1,unixepoch()+?)
    ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count`).get(hash(key), seconds)
  if (Number(row?.count) === max + 1 &&
    /^(login:|register:|\/api\/auth\/|recovery:)/.test(key))
    console.warn('账号请求超过频率限制', key.split(':')[0])
  return Number(row?.count) <= max
}

export const mailEnabled = () => !!(process.env.RFY_MAIL_KEY && process.env.RFY_MAIL_FROM)
const validEmail = (email: string) => email.length <= 254 &&
  /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) && !/[\x00-\x1f\x7f]/.test(email)
const validPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 8 && value.length <= 128 && !!value.trim()

async function sendLink(uid: number, email: string, purpose: 'verify' | 'reset') {
  const secret = token()
  db.prepare(`INSERT INTO email_links VALUES(?,?,?,unixepoch()+?)
    ON CONFLICT(uid,purpose) DO UPDATE SET digest=excluded.digest,expires=excluded.expires`)
    .run(hash(secret), uid, purpose, purpose === 'verify' ? 86400 : 1800)
  const subject = purpose === 'verify' ? 'RFY Net 邮箱验证' : 'RFY Net 密码重置'
  const link = new URL('/', webOrigin)
  link.hash = purpose + '=' + secret
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RFY_MAIL_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.RFY_MAIL_FROM, to: [email], subject, text: subject + '\n' + link }),
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw Error('mail')
  } catch {
    db.prepare('DELETE FROM email_links WHERE digest=?').run(hash(secret))
    console.error('RFY Net 邮件发送失败')
  }
}

export async function emailRecovery(req: import('node:http').IncomingMessage, action: string) {
  const input = await readCredentials(req)
  if (action === 'verify-request' || action === 'reset-request') {
    if (!mailEnabled()) return { status: 503, error: 'unavailable' }
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
    if (!validEmail(email)) return { status: 400, error: 'invalid_email' }
    const account = credentials(email)
    const verify = action === 'verify-request'
    if (authLimit('send:' + email, 3, 900) && account &&
      (!verify || !db.prepare('SELECT 1 FROM verified_email WHERE uid=?').get(account.uid)))
      void sendLink(account.uid, email, verify ? 'verify' : 'reset')
    return { status: 200, ok: true }
  }
  if (typeof input?.token !== 'string' || input.token.length > 128)
    return { status: 400, error: 'expired' }
  const digest = hash(input.token)
  const purpose = action === 'verify' ? 'verify' : 'reset'
  const lookup = db.prepare('SELECT uid FROM email_links WHERE digest=? AND purpose=? AND expires>unixepoch()')
  const account = lookup.get(digest, purpose)
  if (!account) return { status: 400, error: 'expired' }
  if (!validPassword(input.password)) return { status: 400, error: 'invalid_password' }
  if (active >= 2) return { status: 429, error: 'busy' }
  active++
  try {
    const saved = purpose === 'verify' ? db.prepare('SELECT salt,scrypt_v1 FROM email_credentials WHERE uid=?')
      .get(account.uid) as { salt: Uint8Array; scrypt_v1: Uint8Array } | undefined : undefined
    if (purpose === 'verify' && !saved) return { status: 400, error: 'expired' }
    const salt = saved?.salt ?? randomBytes(16)
    const password = await derive(input.password, salt, 64, v1)
    if (saved && !timingSafeEqual(saved.scrypt_v1, password)) return { status: 401, error: 'invalid_credentials' }
    db.exec('BEGIN IMMEDIATE')
    try {
      if (!lookup.get(digest, purpose)) {
        db.exec('ROLLBACK')
        return { status: 400, error: 'expired' }
      }
      if (purpose === 'reset') {
        db.prepare('UPDATE email_credentials SET salt=?,scrypt_v1=? WHERE uid=?').run(salt, password, account.uid)
        db.prepare('DELETE FROM sessions WHERE uid=?').run(account.uid)
        db.prepare('DELETE FROM email_links WHERE uid=?').run(account.uid)
      } else db.prepare('DELETE FROM email_links WHERE digest=?').run(digest)
      db.prepare('INSERT OR IGNORE INTO verified_email VALUES(?)').run(account.uid)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return { status: 200, ok: true }
  } finally {
    active--
  }
}

const derive = (password: string, salt: Uint8Array, size: number, opts: typeof v1) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, size, opts, (err, key) => (err ? reject(err) : resolve(key))),
  )
const v1 = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
let active = 0

async function readCredentials(req: import('node:http').IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return null
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 4096) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

export async function emailAuth(
  req: import('node:http').IncomingMessage,
  register: boolean,
  previous: string,
) {
  const input = await readCredentials(req)
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
  const password = input?.password
  const username = nickname(input?.username)
  if (register && input?.username !== undefined && !username)
    return { status: 400, error: 'invalid_username' }
  if (!validEmail(email))
    return { status: 400, error: 'invalid_email' }
  if (!validPassword(password))
    return { status: 400, error: 'invalid_password' }
  if (!authLimit((register ? 'register:' : 'login:') + email, register ? 4 : 10, 900))
    return { status: 429, error: 'busy' }
  if (active >= 2) return { status: 429, error: 'busy' }
  active++
  try {
    const account = register ? null : credentials(email)
    const salt = account?.salt ?? randomBytes(16)
    const digest = await derive(password, salt, 64, v1)
    if (register) {
      const session = registerEmail(email, salt, digest, previous, username ?? undefined, !mailEnabled())
      if (mailEnabled()) {
        if (session === '') {
          const created = credentials(email)
          if (created) void sendLink(created.uid, email, 'verify')
        }
        return { verification: true }
      }
      return session ? { session } : { status: 409, error: 'email_taken' }
    }
    const latest = credentials(email)
    if (!account || !latest || latest.uid !== account.uid || !timingSafeEqual(latest.scrypt_v1, digest))
      return { status: 401, error: 'invalid_credentials' }
    try {
      accountOpen(account.uid)
      if (mailEnabled() && !db.prepare('SELECT 1 FROM verified_email WHERE uid=?').get(account.uid))
        return { status: 403, error: 'unverified' }
      return { session: loginEmail(account.uid, previous) }
    } catch (error) {
      if (error instanceof BanError) return { status: 403, error: 'banned', ban: error.ban }
      throw error
    }
  } finally {
    active--
  }
}
