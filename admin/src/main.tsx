import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'

type Role = 'super' | 'sub'
type Tab = 'home' | 'players' | 'rooms' | 'matches' | 'staff'
type Seat = { uid: number; name: string; ready?: boolean; online?: boolean }
type Row = Record<string, unknown>
type LogLine = { at: number; level: string; message: string }
const roleName: Record<Role, string> = {
  super: '最高权限管理者',
  sub: '子级管理者',
}
const banDurations = [
  { seconds: 3600, label: '1 小时' },
  { seconds: 86400, label: '1 天' },
  { seconds: 604800, label: '7 天' },
  { seconds: 2592000, label: '30 天' },
  { seconds: 0, label: '永久' },
]
const phaseName: Record<string, string> = {
  waiting: '等待中',
  playing: '战斗中',
  finished: '已结束',
  closed: '已关闭',
}
const tabs: { id: Tab; label: string }[] = [
  { id: 'home', label: '首页' },
  { id: 'players', label: '玩家' },
  { id: 'rooms', label: '房间' },
  { id: 'matches', label: '对局' },
  { id: 'staff', label: '管理者' },
]
const bulkByTab: Partial<Record<Tab, { id: string; label: string }[]>> = {
  players: [{ id: 'clear-accounts', label: '一键清空所有账号' }],
  rooms: [
    { id: 'close-rooms', label: '一键关停所有房间' },
    { id: 'clear-rooms', label: '一键清空所有房间数据' },
  ],
  matches: [{ id: 'clear-records', label: '一键清空所有记录数据' }],
}

async function api(path: string, body?: unknown) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    credentials: 'include',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = res.status === 204 ? null : await res.json()
  if (!res.ok) throw Error(data?.error || '请求失败')
  return data
}

function busyTitle(row: Row) {
  if (row.playing) return '玩家正在游戏'
  if (row.room) return '玩家正在房间中'
  return ''
}

function stamp(value: unknown) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n).toLocaleString() : '—'
}

function banLabel(row: Row) {
  if (row.status !== 'frozen') return '正常'
  return Number(row.bannedUntil) > 0 ? '已封禁至 ' + stamp(row.bannedUntil) : '永久封禁'
}

function downloadJson(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}

async function readJsonFile(file: File) {
  const text = await file.text()
  try {
    return JSON.parse(text) as unknown
  } catch {
    return {
      runtime: text
        .split(/\r?\n/)
        .filter(Boolean)
        .map((message) => ({ at: Date.now(), level: 'info', message })),
    }
  }
}

function asLogs(data: unknown): { runtime: LogLine[]; errors: LogLine[] } {
  if (Array.isArray(data)) {
    const runtime = data as LogLine[]
    return { runtime, errors: runtime.filter((line) => line.level === 'error') }
  }
  const pack = (data ?? {}) as { runtime?: LogLine[]; errors?: LogLine[]; text?: string }
  const runtime = pack.runtime ?? []
  return { runtime, errors: pack.errors ?? runtime.filter((line) => line.level === 'error') }
}

function Field({ label, value }: { label: string; value: unknown }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value == null || value === '' ? '—' : String(value)}</dd>
    </>
  )
}

type Site = { announcement: string; version: string; online: number; rooms: number }
type Ticket = {
  id: number; uid: number | null; kind: 'feedback' | 'report' | 'appeal'; body: string
  contact: string; context: string; status: 'open' | 'closed'; reply: string
}
function Community({ role }: { role: Role }) {
  const [site, setSite] = useState<Site>()
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<{ id: string; timeline: unknown[] }>()
  const [step, setStep] = useState(0)

  async function refresh() {
    const [status, requests] = await Promise.all([api('/api/admin/site'), api('/api/admin/support')])
    setSite(status)
    setTickets(requests)
  }
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try {
      await work()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void run(refresh) }, [])

  return <section>
    <h2>站点与工单</h2>
    <button type="button" disabled={busy} onClick={() => run(refresh)}>刷新站点与工单</button>
    {site && <>
      <p>{site.online} 人在线 · {site.rooms} 个活动房间</p>
      {role === 'super' && <form className="login" onSubmit={(event) => {
        event.preventDefault()
        const fields = Object.fromEntries(new FormData(event.currentTarget))
        void run(async () => {
          setSite(await api('/api/admin/site', fields))
          setMessage('公告和版本号已保存')
        })
      }}>
        <label>版本号 <input name="version" maxLength={40} required value={site.version}
          onChange={(event) => setSite({ ...site, version: event.target.value })} /></label>
        <label>首页公告 <textarea name="announcement" maxLength={2000} rows={4} value={site.announcement}
          onChange={(event) => setSite({ ...site, announcement: event.target.value })} /></label>
        <button className="primary" disabled={busy}>保存站点设置</button>
      </form>}
    </>}
    <p role="status">{message}</p>
    {tickets.map((ticket) => {
      const context = JSON.parse(ticket.context) as { matchId?: string; sequence?: number }
      return <details key={ticket.id}>
        <summary>#{ticket.id} · {{ feedback: '问题反馈', report: '举报', appeal: '账号申诉' }[ticket.kind]} · {ticket.status === 'open' ? '待处理' : '已处理'}</summary>
        <p>{ticket.uid ? 'UID ' + ticket.uid : '未登录提交'} {ticket.contact}</p>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ticket.body}</p>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(context, null, 2)}</pre>
        {context.matchId && <button type="button" disabled={busy} onClick={() => run(async () => {
          const id = context.matchId!
          const path = '/api/admin/matches/' + encodeURIComponent(id)
          const match = await api(path)
          const data = await api(path + '/review', {
            version: match.version, confirm: id, requestId: crypto.randomUUID(),
          })
          setReview(data)
          setStep(Math.min(context.sequence ?? 0, data.timeline.length - 1))
        })}>打开受控回放</button>}
        <form className="login" key={ticket.status + ticket.reply} onSubmit={(event) => {
          event.preventDefault()
          const fields = Object.fromEntries(new FormData(event.currentTarget))
          void run(async () => {
            await api('/api/admin/support/' + ticket.id, {
              ...fields, previousStatus: ticket.status, previousReply: ticket.reply,
            })
            setTickets(await api('/api/admin/support'))
            setMessage('工单已更新')
          })
        }}>
          <label>处理结果 <textarea name="reply" required maxLength={2000} defaultValue={ticket.reply} /></label>
          <label>状态 <select name="status" defaultValue={ticket.status}>
            <option value="open">处理中</option><option value="closed">已处理</option>
          </select></label>
          <button disabled={busy}>保存处理结果</button>
        </form>
      </details>
    })}
    {review && <section>
      <h3>受控回放 · {review.id}</h3>
      <label>步骤 {step} / {review.timeline.length - 1} <input type="range" min={0}
        max={review.timeline.length - 1} value={step} onChange={(event) => setStep(Number(event.target.value))} /></label>
      <button onClick={() => setReview(undefined)}>关闭回放</button>
      <pre style={{ overflow: 'auto', maxHeight: '50vh' }}>{JSON.stringify(review.timeline[step], null, 2)}</pre>
    </section>}
  </section>
}

function Admin() {
  const [ready, setReady] = useState(false)
  const [role, setRole] = useState<Role | null>(null)
  const [name, setName] = useState('')
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [tab, setTab] = useState<Tab>('home')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [detail, setDetail] = useState<Row | null>(null)
  const [logs, setLogs] = useState<{ runtime: LogLine[]; errors: LogLine[] }>({ runtime: [], errors: [] })
  const [importedLogs, setImportedLogs] = useState(false)
  const [showJson, setShowJson] = useState(false)
  const [jsonText, setJsonText] = useState('')
  const [prompt, setPrompt] = useState<{
    title: string
    detail: string
    ban?: boolean
    run: (duration: number, reason?:string) => Promise<void>
  } | null>(null)
  const [banReason,setBanReason]=useState('')
  const [banSeconds, setBanSeconds] = useState(86400)
  const [staffName, setStaffName] = useState('')
  const [staffPassword, setStaffPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const serverFile = useRef<HTMLInputElement>(null)
  const matchFile = useRef<HTMLInputElement>(null)

  async function loadSession() {
    const res = await fetch('/api/admin/session', { credentials: 'include' })
    if (res.status === 401) {
      setRole(null)
      setReady(true)
      return
    }
    const session = await res.json()
    if (!res.ok) throw Error(session.error || '无法连接服务端')
    setRole(session.role)
    setName(session.username)
    setReady(true)
  }
  useEffect(() => {
    loadSession().catch((e) => {
      setError(e instanceof Error ? e.message : '无法连接服务端')
      setReady(true)
    })
  }, [])

  async function refresh(next = tab, q = query) {
    if (next === 'home') {
      setLogs(await api('/api/admin/logs'))
      setImportedLogs(false)
      setDetail(null)
      setShowJson(false)
      return
    }
    const list = await api(
      next === 'staff' ? '/api/admin/staff' : '/api/admin/' + next + (q ? '?q=' + encodeURIComponent(q) : ''),
    )
    setRows(list)
    setDetail(null)
    setShowJson(false)
  }
  useEffect(() => {
    if (!role) return
    refresh().catch((e) => setError(e instanceof Error ? e.message : '读取失败'))
  }, [role, tab])
  useEffect(() => {
    const node = dialog.current
    if (!node) return
    if (prompt && !node.open) node.showModal()
    if (!prompt && node.open) node.close()
  }, [prompt])

  async function open(id: string) {
    if (tab === 'staff' || tab === 'home') return
    setError('')
    const data = await api('/api/admin/' + tab + '/' + id)
    setDetail(data)
    setJsonText(JSON.stringify(data, null, 2))
    setShowJson(false)
  }
  async function act(path: string, version: number, confirm: string, extra?: Record<string, unknown>) {
    setBusy(true)
    setError('')
    try {
      await api(path, { version, confirm, requestId: crypto.randomUUID(), ...extra })
      setPrompt(null)
      await refresh()
      if (tab !== 'home' && !path.endsWith('/delete')) await open(confirm)
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  function ask(title: string, detail: string, run: (duration: number, reason?:string) => Promise<void>, ban = false) {
    setBanReason('')
    setBanSeconds(86400)
    setPrompt({ title, detail, run, ban })
  }
  function guardPlayer(row: Row, title: string, detail: string, run: (duration: number, reason?:string) => Promise<void>, ban = false) {
    const warning = busyTitle(row)
    if (warning) ask(warning, '该玩家当前在房间 ' + String(row.room) + '。' + detail, run, ban)
    else if (title || ban) ask(title || '封禁玩家', detail, run, ban)
    else void run(0)
  }
  async function runBulk(id: string) {
    setBusy(true)
    setError('')
    try {
      await api('/api/admin/bulk/' + id, { confirm: id, requestId: crypto.randomUUID() })
      setPrompt(null)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  async function exportPlayer(id: string) {
    setError('')
    try {
      downloadJson('player-' + id + '-logs.json', await api('/api/admin/players/' + id + '/logs'))
    } catch (e) {
      setError(e instanceof Error ? e.message : '导出失败')
    }
  }
  async function applyPlayerJson() {
    if (!detail?.uid) return
    const parsed = JSON.parse(jsonText) as Row
    const id = String(detail.uid)
    await act('/api/admin/players/' + id + '/profile', Number(parsed.version ?? detail.version), id, {
      json: parsed,
    })
  }

  if (!ready) return <main className="admin"><p>正在连接服务端…</p></main>
  if (!role)
    return (
      <main className="admin">
        <h1>开发者后台</h1>
        <p>开发者后台使用独立账号，与体验玩家和普通登录无关。</p>
        <form
          className="panel login"
          onSubmit={async (event) => {
            event.preventDefault()
            setError('')
            try {
              await api('/api/admin/login', { name: account, password })
              await loadSession()
            } catch {
              setError('账号或密码不正确')
            }
          }}
        >
          <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="后台账号" />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="密码"
          />
          <button className="primary">登录</button>
          {error && <p className="error">{error}</p>}
        </form>
      </main>
    )

  const canPlayers = role === 'super' || role === 'sub'
  const canRooms = role === 'super' || role === 'sub'
  const canMatch = role === 'super' || role === 'sub'
  const canClear = role === 'super'
  const seats = (detail?.seats as Seat[] | undefined) ?? []
  const roomLogs = (detail?.logs as { level: string; message: string; at: number }[] | undefined) ?? []
  const roomEvents = (detail?.events as { kind: string; at: number; uid: number | null }[] | undefined) ?? []
  const pageBulk = canClear ? (bulkByTab[tab] ?? []) : []
  const visibleTabs = tabs.filter((item) => item.id !== 'staff' || role === 'super')
  const playerDecks = (detail?.decks as { id: number; name: string; title: string; version: number; disabled: number }[] | undefined) ?? []
  const playerMatches = (detail?.matches as { id: string; room: string | null; created: number }[] | undefined) ?? []
  const matchPlayers = (detail?.players as { uid: number; name: string | null }[] | undefined) ?? []
  const matchNotes = (detail?.notes as { id: number; body: string; at: number }[] | undefined) ?? []
  const matchLog = (detail?.log as { kind: string; summary: string; at: number }[] | undefined) ?? []

  function rowId(row: Row) {
    return String(row.uid ?? row.code ?? row.id)
  }
  function rowVersion(row: Row) {
    return Number(row.version ?? 0)
  }

  return (
    <main className="admin">
      <h1>开发者后台</h1>
      <p>
        {name} · {roleName[role]}
      </p>
      <div className="row actions spread">
        {visibleTabs.map((item) => (
          <button key={item.id} className={tab === item.id ? 'primary' : ''} onClick={() => setTab(item.id)}>
            {item.label}
          </button>
        ))}
        <button
          className="end"
          onClick={async () => {
            await fetch('/api/admin/session', { method: 'DELETE', credentials: 'include' })
            setRole(null)
            setDetail(null)
          }}
        >
          退出
        </button>
      </div>
      {tab === 'staff' ? (
        <section className="panel">
          <form
            className="login"
            onSubmit={async (event) => {
              event.preventDefault()
              setBusy(true)
              setError('')
              try {
                await api('/api/admin/staff', { name: staffName, password: staffPassword })
                setStaffName('')
                setStaffPassword('')
                await refresh('staff')
              } catch (e) {
                setError(e instanceof Error ? e.message : '创建失败')
              } finally {
                setBusy(false)
              }
            }}
          >
            <input value={staffName} onChange={(e) => setStaffName(e.target.value)} placeholder="子级管理者账号" />
            <input
              type="password"
              value={staffPassword}
              onChange={(e) => setStaffPassword(e.target.value)}
              placeholder="密码，至少 8 位"
            />
            <button className="primary" disabled={busy}>
              创建子级管理者
            </button>
          </form>
          <table>
            <thead>
              <tr>
                <th>账号</th>
                <th>权限</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={String(row.id)}>
                  <td>{String(row.name)}</td>
                  <td>{row.role === 'super' ? '最高权限' : '子级'}</td>
                  <td>{row.disabled ? '已停用' : '可用'}</td>
                  <td className="table-actions">
                    {row.role === 'sub' && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() => {
                            const password = staffPassword.trim()
                            if (password.length < 8) {
                              setError('请先在上方填写至少 8 位的新密码')
                              return
                            }
                            ask('更新密码', '将更新 ' + String(row.name) + ' 的登录密码，并使其重新登录。', async () => {
                              setBusy(true)
                              try {
                                await api('/api/admin/staff/' + String(row.id) + '/password', { password })
                                setStaffPassword('')
                                setPrompt(null)
                                await refresh('staff')
                              } catch (e) {
                                setError(e instanceof Error ? e.message : '更新失败')
                              } finally {
                                setBusy(false)
                              }
                            })
                          }}
                        >
                          更新密码
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            ask(
                              row.disabled ? '启用管理者' : '停用管理者',
                              String(row.name),
                              async () => {
                                setBusy(true)
                                try {
                                  await api(
                                    '/api/admin/staff/' + String(row.id) + (row.disabled ? '/enable' : '/disable'),
                                    {},
                                  )
                                  setPrompt(null)
                                  await refresh('staff')
                                } catch (e) {
                                  setError(e instanceof Error ? e.message : '操作失败')
                                } finally {
                                  setBusy(false)
                                }
                              },
                            )
                          }
                        >
                          {row.disabled ? '启用' : '停用'}
                        </button>
                        <button
                          className="danger"
                          disabled={busy}
                          onClick={() =>
                            ask('删除管理者', '将删除子级管理者 ' + String(row.name) + '。', async () => {
                              setBusy(true)
                              try {
                                await api('/api/admin/staff/' + String(row.id) + '/delete', {})
                                setPrompt(null)
                                await refresh('staff')
                              } catch (e) {
                                setError(e instanceof Error ? e.message : '删除失败')
                              } finally {
                                setBusy(false)
                              }
                            })
                          }
                        >
                          删除
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : tab === 'home' ? (
        <section className="panel">
          <Community role={role} />
          <div className="row">
            <button onClick={() => refresh('home').catch((e) => setError(e.message))}>刷新日志</button>
            <button onClick={() => serverFile.current?.click()}>导入服务器日志</button>
            <button onClick={() => setShowJson((open) => !open)}>{showJson ? '关闭 JSON' : '打开 JSON'}</button>
            <input
              ref={serverFile}
              type="file"
              accept="application/json,text/plain,.json,.log,.txt"
              hidden
              onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                try {
                  const data = await readJsonFile(file)
                  setLogs(asLogs(data))
                  setImportedLogs(true)
                  setJsonText(JSON.stringify(data, null, 2))
                  setError('')
                } catch (e) {
                  setError(e instanceof Error ? e.message : '无法读取日志文件')
                }
              }}
            />
          </div>
          {importedLogs && <p className="hint">当前显示导入的服务器日志。</p>}
          <h2>运行日志</h2>
          <div className="log-list">
            {logs.runtime.length
              ? logs.runtime.map((line, index) => (
                  <p key={index}>
                    {stamp(line.at)} · {line.level} · {line.message}
                  </p>
                ))
              : '暂无运行日志'}
          </div>
          <h2>报错</h2>
          <div className="log-list error">
            {logs.errors.length
              ? logs.errors.map((line, index) => (
                  <p key={index}>
                    {stamp(line.at)} · {line.message}
                  </p>
                ))
              : '暂无报错'}
          </div>
          {showJson && <pre>{JSON.stringify(logs, null, 2)}</pre>}
        </section>
      ) : (
        <section className="panel">
          {pageBulk.length > 0 && (
            <div className="row actions">
              {pageBulk.map((item) => (
                <button
                  key={item.id}
                  className="danger"
                  disabled={busy}
                  onClick={() =>
                    ask(item.label, '此操作会立即生效，且不能从后台撤销。', () => runBulk(item.id))
                  }
                >
                  {item.label}
                </button>
              ))}
              {tab === 'matches' && (
                <>
                  <button onClick={() => matchFile.current?.click()}>导入对局日志</button>
                  <input
                    ref={matchFile}
                    type="file"
                    accept="application/json,.json"
                    hidden
                    onChange={async (event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (!file) return
                      try {
                        const data = (await readJsonFile(file)) as Row
                        setDetail(data)
                        setJsonText(JSON.stringify(data, null, 2))
                        setShowJson(false)
                        setError('')
                      } catch (e) {
                        setError(e instanceof Error ? e.message : '无法读取对局日志')
                      }
                    }}
                  />
                </>
              )}
            </div>
          )}
          {tab === 'matches' && !canClear && (
            <div className="row actions">
              <button onClick={() => matchFile.current?.click()}>导入对局日志</button>
              <input
                ref={matchFile}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={async (event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (!file) return
                  try {
                    const data = (await readJsonFile(file)) as Row
                    setDetail(data)
                    setJsonText(JSON.stringify(data, null, 2))
                    setShowJson(false)
                    setError('')
                  } catch (e) {
                    setError(e instanceof Error ? e.message : '无法读取对局日志')
                  }
                }}
              />
            </div>
          )}
          <div className="row spread">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="筛选" />
            <button onClick={() => refresh().catch((e) => setError(e.message))}>查询</button>
          </div>
          <table>
            <thead>
              <tr>
                {tab === 'rooms' ? (
                  <>
                    <th>房号</th>
                    <th>状态</th>
                    <th>房间内账号</th>
                  </>
                ) : (
                  <>
                    <th>对象</th>
                    <th>摘要</th>
                  </>
                )}
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const id = rowId(row)
                const version = rowVersion(row)
                const roomSeats = (row.seats as Seat[] | undefined) ?? []
                return (
                  <tr
                    key={id}
                    className="pick"
                    onClick={() => open(id).catch((e) => setError(e.message))}
                  >
                    {tab === 'rooms' ? (
                      <>
                        <td>
                          {String(row.code)} {String(row.name ?? '')}
                        </td>
                        <td>{phaseName[String(row.phase)] ?? String(row.phase)}</td>
                        <td>{roomSeats.map((seat) => seat.uid + ' ' + seat.name).join('、') || '空'}</td>
                      </>
                    ) : (
                      <>
                        <td>{id}</td>
                        <td>
                          {String(row.username ?? row.name ?? '')} {String(row.account ?? row.archive ?? '')}
                          {tab === 'players' ? ' · ' + banLabel(row) : ''}
                        </td>
                      </>
                    )}
                    <td className="table-actions" onClick={(event) => event.stopPropagation()}>
                      {tab === 'players' && (
                        <button disabled={busy} onClick={() => exportPlayer(id)}>
                          导出日志
                        </button>
                      )}
                      {tab === 'players' && canPlayers && (
                        <>
                          {row.status !== 'frozen' ? (
                            <button
                              disabled={busy}
                              onClick={() =>
                                guardPlayer(
                                  row,
                                  '封禁玩家',
                                  '封禁后该玩家不能登录或入房。请选择封禁时长。',
                                  (duration,reason) =>
                                    act('/api/admin/players/' + id + '/freeze', version, id, { duration, reason }),
                                  true,
                                )
                              }
                            >
                              封禁
                            </button>
                          ) : (
                            <button
                              disabled={busy}
                              onClick={() =>
                                guardPlayer(row, '', '', () =>
                                  act('/api/admin/players/' + id + '/unfreeze', version, id),
                                )
                              }
                            >
                              解封
                            </button>
                          )}
                          <button
                            disabled={busy}
                            onClick={() => act('/api/admin/players/' + id + '/revoke', version, id)}
                          >
                            下线
                          </button>
                          {canClear && (
                            <>
                              <button
                                className="danger"
                                disabled={busy}
                                onClick={() =>
                                  guardPlayer(row, '清理账号数据', '将删除该玩家的卡组、对局记录、房间和登录会话。', () =>
                                    act('/api/admin/players/' + id + '/clear', version, id),
                                  )
                                }
                              >
                                清理账号数据
                              </button>
                              <button
                                className="danger"
                                disabled={busy}
                                onClick={() =>
                                  guardPlayer(row, '删除用户', '将删除该用户及其卡组、对局记录、房间和登录会话。', () =>
                                    act('/api/admin/players/' + id + '/delete', version, id),
                                  )
                                }
                              >
                                删除用户
                              </button>
                            </>
                          )}
                        </>
                      )}
                      {tab === 'rooms' && canRooms && row.phase === 'waiting' && (
                        <button disabled={busy} onClick={() => act('/api/admin/rooms/' + id + '/close', version, id)}>
                          关闭等待房
                        </button>
                      )}
                      {tab === 'rooms' && canMatch && row.phase === 'playing' && (
                        <button disabled={busy} onClick={() => act('/api/admin/rooms/' + id + '/terminate', version, id)}>
                          终止对局
                        </button>
                      )}
                      {tab === 'matches' && (
                        <button
                          disabled={busy}
                          onClick={async () => {
                            const data = await api('/api/admin/matches/' + id + '/export')
                            downloadJson('match-' + id + '.json', data)
                            setDetail(data)
                            setJsonText(JSON.stringify(data, null, 2))
                          }}
                        >
                          脱敏导出
                        </button>
                      )}
                      {tab === 'matches' && canMatch && (
                        <>
                          <button disabled={busy} onClick={() => act('/api/admin/matches/' + id + '/review', version, id)}>
                            受控复核
                          </button>
                          <button disabled={busy} onClick={() => act('/api/admin/matches/' + id + '/retry', version, id)}>
                            重试归档
                          </button>
                          <button disabled={busy} onClick={() => act('/api/admin/matches/' + id + '/notes', version, id)}>
                            添加备注
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
      {detail && tab !== 'home' && (
        <section className="panel">
          <div className="row">
            <button onClick={() => setShowJson((open) => !open)}>{showJson ? '关闭 JSON' : '打开 JSON'}</button>
            {tab === 'players' && canPlayers && showJson && (
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  guardPlayer(detail, '应用账号 JSON', '将按 JSON 更新昵称和状态。', () =>
                    applyPlayerJson().catch((e) => setError(e instanceof Error ? e.message : 'JSON 无效')),
                  )
                }
              >
                应用 JSON
              </button>
            )}
          </div>
          {tab === 'players' && (
            <>
              <h2>玩家资料</h2>
              <dl className="kv">
                <Field label="UID" value={detail.uid} />
                <Field label="昵称" value={detail.username} />
                <Field label="账号" value={detail.account} />
                <Field label="平台" value={detail.provider} />
                <Field label="状态" value={banLabel(detail)} />
                <Field label="最近登录" value={stamp(detail.lastLogin)} />
                <Field label="积分" value={detail.score} />
                <Field label="胜场" value={detail.wins} />
                <Field label="总场数" value={detail.totalMatches} />
                <Field label="所在房间" value={detail.room ? detail.room + ' · ' + (phaseName[String(detail.roomPhase)] ?? detail.roomPhase) : '无'} />
              </dl>
              <h2>卡组</h2>
              <table>
                <thead>
                  <tr>
                    <th>编号</th>
                    <th>名称</th>
                    <th>系列</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {playerDecks.length ? (
                    playerDecks.map((deck) => (
                      <tr key={deck.id}>
                        <td>{deck.id}</td>
                        <td>{deck.name}</td>
                        <td>{deck.title}</td>
                        <td>{deck.disabled ? '已停用' : '可用'}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4}>暂无卡组</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <h2>对局</h2>
              <table>
                <thead>
                  <tr>
                    <th>对局</th>
                    <th>房间</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {playerMatches.length ? (
                    playerMatches.map((match) => (
                      <tr key={match.id}>
                        <td>{match.id}</td>
                        <td>{match.room ?? '—'}</td>
                        <td>{stamp(match.created)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3}>暂无对局</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          )}
          {tab === 'rooms' && (
            <>
              <h2>房间资料</h2>
              <dl className="kv">
                <Field label="房号" value={detail.code} />
                <Field label="名称" value={detail.name} />
                <Field label="模式" value={detail.mode === 'cpu' ? '单机测试' : '双人'} />
                <Field label="状态" value={phaseName[String(detail.phase)] ?? detail.phase} />
                <Field label="对局" value={detail.matchId} />
                <Field label="运行时长" value={Math.round(Number(detail.runtime ?? 0) / 1000) + ' 秒'} />
              </dl>
              <h2>座位</h2>
              <table>
                <thead>
                  <tr>
                    <th>账号</th>
                    <th>准备</th>
                    <th>在线</th>
                  </tr>
                </thead>
                <tbody>
                  {seats.length ? (
                    seats.map((seat) => (
                      <tr key={seat.uid}>
                        <td>
                          {seat.uid} {seat.name}
                        </td>
                        <td>{seat.ready ? '已准备' : '未准备'}</td>
                        <td>{seat.online ? '在线' : '离线'}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3}>空</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <h2>运行日志</h2>
              <div className="log-list">
                {roomEvents.length
                  ? roomEvents.map((event, index) => (
                      <p key={index}>
                        {stamp(event.at)} · {event.kind} · {event.uid ?? ''}
                      </p>
                    ))
                  : '暂无运行日志'}
              </div>
              <h2>报错</h2>
              <div className="log-list error">
                {roomLogs.length
                  ? roomLogs.map((line, index) => (
                      <p key={index}>
                        {stamp(line.at)} · {line.message}
                      </p>
                    ))
                  : '暂无报错'}
              </div>
            </>
          )}
          {tab === 'matches' && (
            <>
              <h2>对局资料</h2>
              <dl className="kv">
                <Field label="对局" value={detail.id} />
                <Field label="房间" value={detail.room} />
                <Field label="归档" value={detail.archive === 'complete' ? '已完成' : detail.archive === 'missing' ? '缺失' : detail.archive} />
                <Field label="阶段" value={detail.phase} />
                <Field label="回合" value={detail.turn} />
                <Field label="创建" value={stamp(detail.created)} />
                <Field label="结束" value={stamp(detail.ended)} />
                <Field
                  label="双方"
                  value={matchPlayers.map((player) => player.uid + ' ' + (player.name ?? '')).join('、')}
                />
              </dl>
              <h2>备注</h2>
              <div className="log-list">
                {matchNotes.length
                  ? matchNotes.map((note) => (
                      <p key={note.id}>
                        {stamp(note.at)} · {note.body}
                      </p>
                    ))
                  : '暂无备注'}
              </div>
              <h2>归档日志</h2>
              <div className="log-list">
                {matchLog.length
                  ? matchLog.map((line, index) => (
                      <p key={index}>
                        {stamp(line.at)} · {line.kind} · {line.summary}
                      </p>
                    ))
                  : '暂无归档日志'}
              </div>
            </>
          )}
          {showJson &&
            (tab === 'players' && canPlayers ? (
              <textarea value={jsonText} onChange={(e) => setJsonText(e.target.value)} rows={16} />
            ) : (
              <pre>{jsonText || JSON.stringify(detail, null, 2)}</pre>
            ))}
        </section>
      )}
      {error && <p className="error">{error}</p>}
      {prompt && (
        <dialog ref={dialog} onClose={() => setPrompt(null)}>
          <h2>{prompt.title}</h2>
          <p>{prompt.detail}</p>
          {prompt.ban && <label className="ban-duration">封禁原因（玩家可见）<input value={banReason} maxLength={200} onChange={e=>setBanReason(e.target.value)}/></label>}
          {prompt.ban && (
            <label className="ban-duration">
              封禁时长
              <select value={banSeconds} onChange={(e) => setBanSeconds(Number(e.target.value))}>
                {banDurations.map((item) => (
                  <option key={item.seconds} value={item.seconds}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="row">
            <button onClick={() => dialog.current?.close()}>取消</button>
            <button className="primary" disabled={busy || !!prompt.ban && !banReason.trim()} onClick={() => prompt.run(banSeconds,banReason.trim())}>
              确认
            </button>
          </div>
        </dialog>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Admin />)
