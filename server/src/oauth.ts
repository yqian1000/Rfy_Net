import { begin, consume, token, hash, demo } from './store.ts'

function readOrigin(key: string, fallback: string) {
  const url = new URL(process.env[key] || fallback)
  if (
    url.href !== url.origin + '/' ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
  ) {
    throw Error(key + ' 必须是 HTTPS 源地址，本机开发可用 HTTP')
  }
  return url
}
const demoPort = process.argv.includes('--desktop') ? 5391 : 5291
export const origin = demo
  ? new URL('http://localhost:' + demoPort)
  : readOrigin('APP_ORIGIN', 'http://localhost:5180')
export const webOrigin = demo
  ? 'http://localhost:' + (demoPort - 1)
  : readOrigin('WEB_ORIGIN', 'http://localhost:5173').origin
const providers: Record<string, Record<string, string>> = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    exchange: 'https://oauth2.googleapis.com/token',
    profile: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid profile',
  },
  discord: {
    authorize: 'https://discord.com/oauth2/authorize',
    exchange: 'https://discord.com/api/oauth2/token',
    profile: 'https://discord.com/api/v10/users/@me',
    scope: 'identify',
  },
}
for (const [name, p] of Object.entries(providers)) {
  p.client_id = process.env[name.toUpperCase() + '_CLIENT_ID']?.trim() ?? ''
  p.client_secret = process.env[name.toUpperCase() + '_CLIENT_SECRET']?.trim() ?? ''
  p.redirect_uri = origin.origin + '/api/auth/' + name + '/callback'
}
export const enabled = Object.fromEntries(
  Object.entries(providers).map(([name, p]) => [name, Boolean(p.client_id && p.client_secret)]),
)

export function authorize(name: string, browser: string) {
  const p = providers[name]
  const state = token()
  const verifier = name === 'google' ? token() : ''
  begin(name, browser, state, verifier)
  const query = new URLSearchParams({
    client_id: p.client_id,
    redirect_uri: p.redirect_uri,
    response_type: 'code',
    scope: p.scope,
    state,
  })
  if (verifier) {
    query.set('code_challenge_method', 'S256')
    query.set('code_challenge', hash(verifier))
    query.set('prompt', 'select_account')
  }
  return p.authorize + '?' + query
}

async function request(url: string, options: RequestInit) {
  const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(12000) })
  if (!res.ok) throw Error('Provider rejected request')
  return res.json()
}

export async function callback(name: string, browser: string, params: URLSearchParams) {
  const p = providers[name]
  const pending = consume(name, browser, params.get('state') || '')
  if (!pending) return { error: 'expired' }
  if (params.get('error') === 'access_denied') return { error: 'cancelled' }
  const code = params.get('code')
  if (!code) return { error: 'failed' }
  const body = new URLSearchParams({
    client_id: p.client_id,
    client_secret: p.client_secret,
    redirect_uri: p.redirect_uri,
    grant_type: 'authorization_code',
    code,
  })
  if (pending.verifier) body.set('code_verifier', pending.verifier)
  const { access_token } = await request(p.exchange, { method: 'POST', body })
  if (!access_token) throw Error('Missing token')
  const user = await request(p.profile, { headers: { Authorization: 'Bearer ' + access_token } })
  const subject = name === 'google' ? user.sub : user.id
  if (typeof subject !== 'string' || !subject) throw Error('Missing subject')
  const display = name === 'google' ? user.name : user.global_name || user.username
  return { subject, username: display?.trim().slice(0, 80) || '玩家' }
}
