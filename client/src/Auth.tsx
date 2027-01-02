import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@rfy/contracts'
import { api } from '../public/api.ts'
import { Arena, Showcase } from './Arena.tsx'
import { canLeave } from '../public/arena.ts'
import { Support } from './Support.tsx'
const messages: Record<string, string> = {
  invalid_username: '请输入有效的账号名',
  invalid_email: '请输入有效的邮箱地址。',
  invalid_password: '密码需为 8 至 128 个字符，不能全为空格。',
  email_taken: '该邮箱已注册，请切换到登录。',
  invalid_credentials: '邮箱或密码错误，请重新输入。',
  banned: '账号已封禁，请等待解封后再登录。',
  expired: '授权已过期，请重新登录。',
  cancelled: '已取消授权，可以重新选择账号。',
  unavailable: '该登录方式暂未开放。',
  busy: '登录次数较多，请稍后再试。',
  unverified: '请先验证邮箱，也可以重新发送验证邮件。',
  registration_closed: '当前暂停邮箱注册。',
  failed: '授权未完成，请重新登录。',
}
const reason = new URLSearchParams(location.search).get('error')
const emailLink = new URLSearchParams(location.hash.slice(1))
const emailAction = emailLink.has('verify') ? 'verify' : emailLink.has('reset') ? 'reset' : undefined
const emailToken = emailAction ? emailLink.get(emailAction) : undefined
if (emailAction) history.replaceState(null, '', location.pathname + location.search)

function banned(ban: NonNullable<Session['ban']>) {
  return (
    '账号已封禁。解除时间：' +
    (ban.until ? new Date(ban.until * 1000).toLocaleString('zh-CN') : '永久封禁') +
    '。原因：' +
    (ban.reason || '管理员封禁')
  )
}
const initial = reason && Object.hasOwn(messages, reason) ? messages[reason] : ''
const invite = new URLSearchParams(location.search).get('room') ?? sessionStorage.getItem('rfy-invite')
sessionStorage.removeItem('rfy-invite')
if (location.search || invite)
  history.replaceState(null, '', invite ? '/?room=' + encodeURIComponent(invite) : '/')
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('rfy-auth') : null
export function Auth() {
  const [session, setSession] = useState<Session>()
  const [notice, message] = useState(initial || '正在恢复登录状态…')
  const [error, report] = useState('')
  const [busy, pending] = useState(false)
  const [failed, fail] = useState(false)
  const [register, setRegister] = useState(false)
  const [recovery, recover] = useState<string | undefined>(emailAction)
  const user = session?.user
  const version = useRef(0),
    timer = useRef<number>(0),
    signed = useRef(false)
  const clear = () => {
    report('')
    message('')
  }
  const refresh = useCallback(async () => {
    const id = ++version.current
    clearTimeout(timer.current)
    try {
      const res = await api('/api/auth/me')
      if (!res.ok) throw Error()
      const data: Session = await res.json()
      if (id !== version.current) return
      setSession(data)
      fail(false)
      if (data.user) {
        message('')
        timer.current = window.setTimeout(
          refresh,
          Math.max(1000, Math.min(3000, data.user.expires * 1000 - Date.now() + 500)),
        )
      } else if (data.ban) {
        report('')
        message(banned(data.ban))
      } else if (data.expired || signed.current) message('登录已失效，请重新登录。')
      else message((old) => (old === '正在恢复登录状态…' || old === '暂时无法连接服务器。' ? '' : old))
      signed.current = !!data.user
    } catch {
      if (id !== version.current) return
      if (signed.current) {
        timer.current = window.setTimeout(refresh, 10000)
        return
      }
      fail(true)
      message('暂时无法连接服务器。')
      setSession(undefined)
    }
  }, [])
  useEffect(() => {
    const hide = () => {
      ++version.current
      clearTimeout(timer.current)
      setSession(undefined)
      signed.current = false
    }
    const visible = () => {
      if (!document.hidden) refresh()
    }
    channel?.addEventListener('message', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', visible)
    refresh()
    return () => {
      hide()
      channel?.removeEventListener('message', refresh)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh])
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    pending(true)
    clear()
    try {
      const res = await api(
        register ? '/api/auth/register' : '/api/auth/login',
        'POST',
        Object.fromEntries(new FormData(form)),
      )
      const data = await res.json()
      if (!res.ok || !data.ok)
        return report(data.ban ? banned(data.ban) : messages[data.error] || '请求失败，请稍后重试。')
      form.reset()
      setRegister(false)
      if (data.verification) {
        message('已申请验证邮件，请按邮件提示操作后登录。')
        return
      }
      channel?.postMessage('login')
      await refresh()
    } catch {
      report('无法连接登录服务，请检查网络后重试。')
    } finally {
      pending(false)
    }
  }
  async function submitRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    pending(true)
    clear()
    try {
      const response = await api('/api/auth/' + recovery, 'POST', { ...fields, token: emailToken })
      const data = await response.json()
      if (!response.ok) return report(messages[data.error] || messages.failed)
      recover(undefined)
      message(recovery === 'verify' ? '邮箱已验证，请登录。' :
        recovery === 'reset' ? '密码已更新，请重新登录。' : '如果邮箱符合条件，你将收到邮件。')
    } catch {
      report('无法连接账号服务。')
    } finally {
      pending(false)
    }
  }
  async function external(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    pending(true)
    message('正在登录…')
    try {
      const res = await api(e.currentTarget.getAttribute('action')!, 'POST')
      const data = await res.json()
      if (res.ok && data.location) {
        const code = new URLSearchParams(location.search).get('room')
        if (code) sessionStorage.setItem('rfy-invite', code)
        return location.assign(data.location)
      }
      message(data.ban ? banned(data.ban) : messages[data.error] || messages.failed)
    } catch {
      message(messages.failed)
    } finally {
      pending(false)
    }
  }
  async function logout() {
    if (!canLeave()) return
    pending(true)
    try {
      if (!(await api('/api/auth/session', 'DELETE')).ok) throw Error()
      signed.current = false
      clear()
      setSession(undefined)
      channel?.postMessage('logout')
      await refresh()
    } catch {
      report('退出失败，请检查网络后重试。')
    } finally {
      pending(false)
    }
  }
  return (
    <>
      {(!user || recovery) && (
        <div id="arena" className="loginScreen">
          <header>
            <div className="logo">
              <img src="/logo_sp.png" alt="Rebirth for you" />
            </div>
          </header>
          <div id="page" className="login">
            <section className="landing">
              <Showcase />
              <section className="panel menus">
                <div id="welcome" hidden={!session || (!!user && !recovery)}>
                  <div className="label" id="modeLabel">
                    {register ? 'PLAYER SIGN UP' : 'PLAYER LOGIN'}
                  </div>
                  <h1 id="heading">{recovery ? {
                    verify: '验证邮箱', reset: '设置新密码', 'verify-request': '重发验证邮件', 'reset-request': '找回密码',
                  }[recovery] : register ? '创建玩家账号' : '登录对战平台'}</h1>
                  {recovery ? <form className="roomForm" onSubmit={submitRecovery}>
                    {recovery.endsWith('-request') && <label>邮箱<input name="email" type="email" required maxLength={254} /></label>}
                    {(recovery === 'reset' || recovery === 'verify') && <label>{recovery === 'reset' ? '新密码' : '账号密码'}
                      <input name="password" type="password" minLength={8} maxLength={128}
                        autoComplete={recovery === 'reset' ? 'new-password' : 'current-password'} required /></label>}
                    <div role="alert">{error}</div>
                    <button className="primary" disabled={busy}>确认</button>
                    <button type="button" onClick={() => { recover(undefined); clear() }}>返回登录</button>
                  </form> : <>
                  <form id="emailForm" onSubmit={login} method="post">
                    {register && (
                      <>
                        <label htmlFor="username">账号名</label>
                        <input id="username" name="username" required maxLength={16} autoComplete="nickname" placeholder="账号名（最多 16 字）" />
                      </>
                    )}
                    <label htmlFor="email">邮箱</label>
                    <input
                      id="email"
                      name="email"
                      type="email"
                      required
                      maxLength={254}
                      autoComplete="username"
                      placeholder="name@example.com"
                      autoCapitalize="none"
                      spellCheck="false"
                    />
                    <label htmlFor="password">密码</label>
                    <input
                      id="password"
                      name="password"
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      key={String(register)}
                      autoComplete={register ? 'new-password' : 'current-password'}
                      placeholder="8 至 128 个字符"
                    />
                    <div id="emailError" role="alert">
                      {error}
                    </div>
                    <button id="submitEmail" type="submit" disabled={busy}>
                      {busy ? (register ? '正在注册…' : '正在登录…') : register ? (session?.emailVerification ? '注册' : '注册并登录') : '登录'}
                    </button>
                  </form>
                  <button
                    type="button"
                    id="switchMode"
                    disabled={busy}
                    onClick={() => {
                      setRegister(!register)
                      clear()
                      requestAnimationFrame(() =>
                        document
                          .getElementById(
                            document.querySelector<HTMLInputElement>('#email')?.value ? 'password' : 'email',
                          )
                          ?.focus(),
                      )
                    }}
                  >
                    {register ? '已有账号？返回登录' : '还没有账号？立即注册'}
                  </button>
                  <div id="otherMethods" hidden={register || busy}>
                    <form
                      method="post"
                      action="/api/auth/local/start"
                      hidden={!session?.providers.local}
                      onSubmit={external}
                    >
                      <button id="local" disabled={busy || !session?.providers.local}>
                        本地体验登录<small>→</small>
                      </button>
                    </form>
                    <form
                      method="post"
                      action="/api/auth/discord/start"
                      hidden={!session?.providers.discord}
                      onSubmit={external}
                    >
                      <button id="discord" disabled={busy || !session?.providers.discord}>
                        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path
                            d="M20 5a18 18 0 0 0-5-1.6l-.7 1.4a17 17 0 0 0-4.6 0L9 3.4A18 18 0 0 0 4 5Q.5 10 .7 17.4q2.6 2 5.7 2.8l1.2-2-2-1 .5-.4a14 14 0 0 0 11.8 0l.5.4-2 1 1.2 2q3.1-.8 5.7-2.8Q23.5 10 20 5M8 15a2 2.4 0 1 1 0-4.8A2 2.4 0 1 1 8 15m8 0a2 2.4 0 1 1 0-4.8 2 2.4 0 1 1 0 4.8"
                            fillRule="evenodd"
                          />
                        </svg>
                        使用 Discord 登录<small></small>
                      </button>
                    </form>
                    <form
                      method="post"
                      action="/api/auth/google/start"
                      hidden={!session?.providers.google}
                      onSubmit={external}
                    >
                      <button id="google" disabled={busy || !session?.providers.google}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285f4"
                            d="M23 12.3q0-1-.2-2.1H12v4.2h6.1a5 5 0 0 1-2.3 3.4l3.6 2.8Q23 17.4 23 12.3"
                          />
                          <path
                            fill="#34a853"
                            d="M12 23.5q4.5 0 7.4-2.9l-3.6-2.8A7 7 0 0 1 5.5 14L2 16.8a11 11 0 0 0 10 6.7"
                          />
                          <path fill="#fbbc05" d="M5.5 14a7 7 0 0 1 0-4L2 7.2a11 11 0 0 0 0 9.6z" />
                          <path
                            fill="#ea4335"
                            d="M12 .5A11 11 0 0 0 2 7.2L5.5 10A7 7 0 0 1 16.7 7L20 3.8A11 11 0 0 0 12 .5"
                          />
                        </svg>
                        使用 Google 登录<small></small>
                      </button>
                    </form>
                  </div>
                  {session?.emailVerification && <div className="supportLinks">
                    <button type="button" onClick={() => { recover('reset-request'); clear() }}>找回密码</button>
                    <button type="button" onClick={() => { recover('verify-request'); clear() }}>重发验证邮件</button>
                  </div>}
                  <Support appeal />
                  </>}
                  <p className="hint" id="demoHint" hidden={!session?.providers.local}>
                    体验环境的账号和数据仅保存在本机。
                  </p>
                </div>
                <div id="message" role="status">
                  {notice}
                </div>
                <button id="retry" hidden={!failed} onClick={refresh}>
                  重新连接
                </button>
              </section>
            </section>
          </div>
        </div>
      )}

      {user && !recovery && (
        <Arena
          key={user.uid}
          user={user}
          refresh={refresh}
          logout={logout}
          busy={busy}
          error={error}
          clear={clear}
        />
      )}
    </>
  )
}
