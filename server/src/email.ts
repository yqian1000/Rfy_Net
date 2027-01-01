import { nickname } from './profile.ts'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

import { BanError, credentials, loginEmail, registerEmail } from './store.ts'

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
  if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) || /[\x00-\x1f\x7f]/.test(email))
    return { status: 400, error: 'invalid_email' }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !password.trim())
    return { status: 400, error: 'invalid_password' }
  if (active >= 2) return { status: 429, error: 'busy' }
  active++
  try {
    const account = register ? null : credentials(email)
    const salt = account?.salt ?? randomBytes(16)
    const digest = await derive(password, salt, 64, v1)
    if (register) {
      const session = registerEmail(email, salt, digest, previous, username ?? undefined)
      return session ? { session } : { status: 409, error: 'email_taken' }
    }
    if (!account || !timingSafeEqual(account.scrypt_v1, digest))
      return { status: 401, error: 'invalid_credentials' }
    try {
      return { session: loginEmail(account.uid, previous) }
    } catch (error) {
      if (error instanceof BanError) return { status: 403, error: 'banned', ban: error.ban }
      throw error
    }
  } finally {
    active--
  }
}
