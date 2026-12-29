import { api } from './api.js'
import { enter, leave, canLeave } from './arena.js'
const $ = id => document.getElementById(id)
const messages = {
  invalid_email: '请输入有效的邮箱地址。',
  invalid_password: '密码需为 8 至 128 个字符，不能全为空格。',
  email_taken: '该邮箱已注册，请切换到登录。',
  invalid_credentials: '邮箱或密码错误，请重新输入。',
  expired: '授权已过期，请重新登录。',
  cancelled: '已取消授权，可以重新选择账号。',
  unavailable: '该登录方式暂未开放。',
  busy: '登录次数较多，请稍后再试。',
  failed: '授权未完成，请重新登录。'
}
const reason = new URLSearchParams(location.search).get('error')
let notice = Object.hasOwn(messages,reason) ? messages[reason] : ''
if (location.search) history.replaceState(null,'','/')
let timer, version = 0
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('rfy-auth') : null
if (channel) channel.onmessage = () => refresh()
let registering = false
function setMode(register) {
  registering = register
  $('heading').textContent = register ? '创建玩家账号' : '登录对战平台'
  $('modeLabel').textContent = register ? 'PLAYER SIGN UP' : 'PLAYER LOGIN'
  $('submitEmail').textContent = register ? '注册并登录' : '登录'
  $('switchMode').textContent = register ? '已有账号？返回登录' : '还没有账号？立即注册'
  $('password').autocomplete = register ? 'new-password' : 'current-password'
  $('password').value = ''
  $('otherMethods').hidden = register
  $('emailError').textContent = notice = $('message').textContent = ''
}
$('switchMode').onclick = () => {
  setMode(!registering)
  $($('email').value ? 'password' : 'email').focus()
}
$('emailForm').onsubmit = async event => {
  event.preventDefault()
  if ($('submitEmail').disabled) return
  $('submitEmail').disabled = $('switchMode').disabled = true
  $('otherMethods').hidden = true
  $('emailError').textContent = notice = $('message').textContent = ''
  $('submitEmail').textContent = registering ? '正在注册…' : '正在登录…'
  try {
    const res = await api(registering ? '/api/auth/register' : '/api/auth/login','POST',{
      email: $('email').value, password: $('password').value
    })
    const data = await res.json()
    if (!res.ok || !data.ok) {
      $('emailError').textContent = messages[data.error] || '请求失败，请稍后重试。'
      return
    }
    $('emailForm').reset()
    setMode(false)
    channel?.postMessage('login')
    await refresh()
  } catch {
    $('emailError').textContent = '无法连接登录服务，请检查网络后重试。'
  } finally {
    $('submitEmail').disabled = $('switchMode').disabled = false
    $('submitEmail').textContent = registering ? '注册并登录' : '登录'
    $('otherMethods').hidden = registering
  }
}
for (const form of document.querySelectorAll('#otherMethods form')) {
  form.onsubmit = async event => {
    event.preventDefault()
    for (const button of document.querySelectorAll('#otherMethods button')) button.disabled = true
    $('message').textContent = '正在登录…'
    try {
      const res = await api(form.getAttribute('action'),'POST')
      const data = await res.json()
      if (res.ok && data.location) return location.assign(data.location)
      notice = messages[data.error] || messages.failed
    } catch { notice = messages.failed }
    await refresh()
  }
}

function clearProfile(exit=true) {
  if (exit) leave()
  $('profile').hidden = true
  $('name').textContent = $('identity').textContent = ''
  $('stats').replaceChildren()
}
async function refresh() {
  const request = ++version
  clearTimeout(timer)
  try {
    const res = await api('/api/auth/me')
    if (!res.ok) throw Error()
    const { user, providers, expired } = await res.json()
    if (request !== version) return
    const wasSignedIn = !$('profile').hidden
    clearProfile(!user)
    $('welcome').hidden = !!user
    $('retry').hidden = true
    $('message').textContent = notice
    if (!user) {
      $('local').form.hidden = !providers.local
      $('local').disabled = !providers.local
      $('demoHint').hidden = !providers.local
      for (const name of ['google','discord']) {
        $(name).form.hidden = !providers[name]
        $(name).disabled = !providers[name]
        $(name).querySelector('small').textContent = providers[name] ? '→' : '暂未开放'
      }
      if (!notice && (expired || wasSignedIn)) $('message').textContent = '登录已失效，请重新登录。'
      return
    }
    $('profile').hidden = false
    enter(user)
    $('name').textContent = user.username
    $('identity').textContent = ({email:'邮箱账号', local:'本地体验', google:'Google', discord:'Discord'})[user.provider] + '  ·  UID ' + user.uid
    for (const [label,value] of [['积分',user.score],['胜场',user.wins],['总场数',user.totalMatches],['卡组',user.deckCount]]) {
      const item = document.createElement('div')
      const number = document.createElement('strong')
      number.textContent = value
      item.append(number,label)
      $('stats').append(item)
    }
    timer = setTimeout(refresh, Math.max(1000,Math.min(60000,user.expires * 1000 - Date.now() + 500)))
  } catch {
    if (request !== version) return
    if (!$('arena').hidden) {
      timer = setTimeout(refresh,10000)
      return
    }
    clearProfile()
    $('welcome').hidden = true
    $('message').textContent = '暂时无法连接服务器。'
    $('retry').hidden = false
  }
}
$('logout').onclick = async () => {
  if (!canLeave()) return
  $('logout').disabled = true
  try {
    const res = await api('/api/auth/session','DELETE')
    if (!res.ok) throw Error()
    clearProfile()
    notice = ''
    channel?.postMessage('logout')
    await refresh()
  } catch {
    $('logoutError').textContent = '退出失败，请检查网络后重试。'
  } finally { $('logout').disabled = false }
}
$('retry').onclick = refresh
window.addEventListener('pageshow',refresh)
window.addEventListener('pagehide', () => { ++version; clearProfile(); clearTimeout(timer) })
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
