import { useEffect, useLayoutEffect, useState, useRef, type FormEvent } from 'react'
import type { Deck, Series, Player } from '@rfy/contracts'
import { canLeave, nextShowcase, paths, request, ruleMessage, tip } from '../public/arena.ts'
import { Icon, img, fallback } from './visuals.tsx'
import { Editor, type Print } from './Editor.tsx'
import { Rooms, roomCode } from './Rooms.tsx'
import { Support } from './Support.tsx'
import { api } from '../public/api.ts'

type Route =
  | 'competition'
  | 'solo'
  | 'join'
  | 'home'
  | 'hub'
  | 'new'
  | 'list'
  | 'edit'
  | 'rooms'
  | 'create'
  | 'room'
  | 'history'
type Page = { route: Route; source?: Deck; code?: string }
type Go = (route: Route, params?: Omit<Page, 'route'>) => void
interface Props {
  user: Player
  refresh: () => void
  logout: () => void
  busy: boolean
  error: string
  clear: () => void
}
export function Showcase() {
  const [cards] = useState<string[]>(nextShowcase)
  const fan = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = fan.current!
    Promise.allSettled([...node.querySelectorAll('img')].map((x) => x.decode())).then(() => {
      if (node.isConnected) node.classList.add('unfolded')
    })
  }, [])
  return (
    <div className="showcase" ref={fan} aria-hidden="true">
      {cards.map((id) => (
        <img key={id} src={img(id)} alt="" />
      ))}
    </div>
  )
}
function Landing({ route }: { route: Route }) {
  const [site, setSite] = useState<{ announcement: string; version: string; online: number; rooms: number }>()
  useEffect(() => {
    if (route !== 'home') return
    const controller = new AbortController()
    const update = async () => {
      try {
        const response = await api('/api/site', 'GET', undefined, controller.signal)
        if (response.ok) setSite(await response.json())
      } catch {
        // Keep the last available status while the connection recovers.
      }
    }
    void update()
    const timer = setInterval(update, 15000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [route])
  const hub = route === 'hub',
    match = route === 'competition'
  function menu(
    id: keyof typeof paths,
    label: string,
    sub: string,
    target?: Route | 'profile',
    highlight = false,
  ) {
    return (
      <button className={'mode ' + (highlight ? 'primary' : '')} data-go={target} disabled={!target}>
        <Icon id={id} />
        <span>
          {label}
          <small>{sub}</small>
        </span>
        {target ? <b>›</b> : <small>筹备中</small>}
      </button>
    )
  }
  return (
    <section className="landing">
      <Showcase />
      <div className="menus">
        <div className="eyebrow">RFY NET　 /　 {hub ? 'DECK BUILDER' : match ? 'MATCH' : 'PLAYER HUB'}</div>
        <h1>{hub ? '卡组构筑' : match ? '比赛' : '主页'}</h1>
        {hub ? (
          <>
            {menu('plus', '新建卡组', '选择系列，开始构筑', 'new', true)}
            {menu('list', '我的卡组列表', '查看和编辑已保存的卡组', 'list')}
          </>
        ) : match ? (
          <>
            {menu('fight', '匹配模式', '自动匹配一位在线对手', 'rooms', true)}
            {menu('people', '单机测试', '创建电脑对战房间', 'solo')}
            {menu('plus', '对局接入', '重连房间或输入房间号、邀请链接', 'join')}
            {menu('cards', '创建房间', '创建双人房，邀请好友', 'create')}
          </>
        ) : (
          <>
            {menu('fight', '比赛', '在线匹配或与好友对战', 'competition', true)}
            {menu('cards', '卡组构筑', '管理卡组，搭配你的阵容', 'hub')}
            {menu('people', '个人资料', '设置头像和昵称', 'profile')}
            {menu('list', '对局记录', '查看已结束的对局', 'history')}
            <div className="siteStatus">
              {site?.announcement && <details open><summary>公告</summary><p>{site.announcement}</p></details>}
              {site && <small>{site.version} · {site.online} 人在线 · {site.rooms} 个活动房间</small>}
              <Support />
            </div>
          </>
        )}
      </div>
    </section>
  )
}
function Heading({ text }: { text: string }) {
  return (
    <div className="heading">
      <button data-go="hub" aria-label="返回卡组构筑">
        <Icon id="back" />
      </button>
      <h1>{text}</h1>
    </div>
  )
}
function NewDeck({ series, go }: { series: Series[]; go: Go }) {
  const [query, filter] = useState(''),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setStatus('正在读取 DeckLog 公开卡组，请稍候…')
    try {
      const source = await request('decks/import', 'POST', {
        code: e.currentTarget.querySelector('input')!.value.trim(),
      })
      if (
        source.cachedAt &&
        !confirm(
          '在线读取失败。使用 ' +
            new Date(source.cachedAt).toLocaleString() +
            ' 的本地缓存导入「' +
            source.name +
            '」？',
        )
      )
        return setStatus('已取消缓存导入，可重新尝试在线读取。')
      if (!series.find((t) => t.id === source.title)?.automated) return alert('尚未完成效果')
      go('edit', { source })
    } catch (e) {
      setStatus(e instanceof Error ? e.message : '导入失败')
    } finally {
      setBusy(false)
    }
  }
  const matches = series.filter((t) =>
    (t.id + ' ' + t.name).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="shelf">
      <Heading text="新建卡组" />
      <form className="import" id="decklogForm" onSubmit={submit}>
        <label htmlFor="decklog">DeckLog</label>
        <input
          id="decklog"
          required
          maxLength={512}
          readOnly={busy}
          spellCheck={false}
          placeholder="代码或链接，如 4RXUN"
        />
        <button type="submit" className="primary" id="importDeck" disabled={busy} aria-busy={busy}>
          导入
        </button>
        <div id="importStatus" role="status">
          {status}
        </div>
      </form>
      <div className="row">
        <h2>选择系列 · {series.length}</h2>
        <input
          id="searchSeries"
          type="search"
          onChange={(e) => filter(e.target.value)}
          placeholder="搜索系列或代号"
          aria-label="搜索系列"
        />
      </div>
      <div className="titles" id="titles">
        {matches.length
          ? matches.map((t) => (
              <button
                key={t.id}
                data-title={t.id}
                disabled={!t.automated}
                className={t.automated ? '' : 'unfinished'}
                onClick={() =>
                  go('edit', {
                    source: {
                      title: t.id,
                      name: (t.name + ' 卡组').slice(0, 48),
                      cards: [],
                    },
                  })
                }
              >
                <img loading="lazy" src={img(t.cover, 180)} alt="" />
                <span>
                  <small>{t.id.toUpperCase()}</small>
                  {t.name}
                </span>
              </button>
            ))
          : '没有匹配的系列'}
      </div>
    </section>
  )
}
type Stored = Deck & { id: number; cover?: string; errors: string[] }
function Workspace({ page, go, refresh }: { page: Page; go: Go; refresh: () => void }) {
  const [editor, setEditor] = useState<{ prints: Print[]; title: Series }>()
  const host = useRef<HTMLDivElement>(null)
  const { route, source } = page
  const matching = route === 'rooms'
  const [online, setOnline] = useState<number>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const update = async () => {
      try {
        const result = await request('rooms/presence', 'POST', { count: matching }, signal)
        if (!signal.aborted && matching) setOnline(result.online)
      } catch {
        if (!signal.aborted && matching) setOnline(undefined)
      }
    }
    if (!matching) setOnline(undefined)
    void update()
    const timer = setInterval(update, matching ? 5000 : 15000)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [matching])
  const [error, fail] = useState('')
  const [data, loaded] = useState<{ series: Series[]; list: Stored[] }>()
  useLayoutEffect(() => {
    let live = true
    async function load() {
      if (!['list', 'new', 'edit'].includes(route)) return
      const [series, list, cards] = await Promise.all([
        request('series'),
        route === 'list' ? request('decks') : [],
        source ? request('cards?title=' + encodeURIComponent(source.title)) : [],
      ])
      if (!live) return
      if (source) {
        const ids = new Set(cards.map((c: { id: string }) => c.id))
        const missing = source.cards.filter(([id]) => !ids.has(id))
        if (
          missing.length &&
          !confirm(
            '以下卡片已不在本系列卡池中：' +
              missing.map(([id]) => id).join('、') +
              '。从编辑副本中移除并继续？保存前不会更改原卡组。',
          )
        )
          return go('list')
        const title = series.find((t: Series) => t.id === source.title)
        if (!title) throw Error('系列不存在')
        setEditor({ prints: cards, title })
      } else loaded({ series, list })
    }
    load().catch((e) => {
      if (live) fail(e.message)
    })
    return () => {
      live = false
    }
  }, [page])
  async function remove(d: Stored) {
    if (!confirm('删除「' + d.name + '」？')) return
    try {
      await request('decks/' + d.id + '?version=' + d.version, 'DELETE')
      if (host.current) {
        refresh()
        go('list')
      }
    } catch (e) {
      if (host.current && e instanceof Error) tip(e.message)
    }
  }
  function contents() {
    if (error)
      return (
        <div className="shelf">
          <Heading text="加载失败" />
          <p>{error}</p>
          <button data-go="hub">返回卡组构筑</button>
        </div>
      )
    if (route === 'home' || route === 'hub' || route === 'competition') return <Landing route={route} />
    if (editor && source) return <Editor {...editor} source={source} refresh={refresh} />
    if (
      route === 'solo' ||
      route === 'join' ||
      route === 'rooms' ||
      route === 'room' ||
      route === 'create' ||
      route === 'history'
    )
      return <Rooms online={online} route={route} code={page.code} open={(code) => go('room', { code })} />
    if (!data) return <p className="waiting">正在加载…</p>
    const { series, list } = data
    if (route === 'new') return <NewDeck series={series} go={go} />
    if (route === 'list')
      return (
        <section className="shelf">
          <Heading text="我的卡组列表" />
          <button className="primary" data-go="new">
            <Icon id="plus" />
            新建卡组
          </button>
          <div className="saved">
            {list.length ? (
              list.map((d, i) => {
                const t = series.find((t) => t.id === d.title)
                return (
                  <article
                    key={d.id}
                    className={
                      (d.errors.length ? 'invalid ' : '') +
                      (!t?.automated || d.unsupportedEffects?.length ? 'unfinished' : '')
                    }
                  >
                    <button data-edit={i} onClick={() => go('edit', { source: d })}>
                      <img loading="lazy" src={img(d.cover || t?.cover, 180)} alt="" />
                      <span>
                        {d.name}
                        <small>
                          {t?.name} · 共 {d.cards.reduce((a, c) => a + c[1], 0)} 张
                        </small>
                      </span>
                    </button>
                    <div className="deckActions">
                      {d.errors.length ? (
                        <button
                          data-errors={i}
                          title={d.errors.join('；')}
                          onClick={() => alert(ruleMessage(d.errors))}
                        >
                          ⚠ 不符合规则 · {d.errors.length} 项
                        </button>
                      ) : (
                        <small>符合构筑规则</small>
                      )}
                      <button data-remove={i} onClick={() => remove(d)}>
                        删除
                      </button>
                    </div>
                  </article>
                )
              })
            ) : (
              <p>还没有保存的卡组。点击「新建卡组」选择系列。</p>
            )}
          </div>
        </section>
      )
    return null
  }
  return (
    <div id="page" ref={host} className={route}>
      {contents()}
    </div>
  )
}
export function Arena({ user, refresh, logout, busy, error, clear }: Props) {
  const [page, set] = useState<Page>(() =>
    roomCode() ? { route: 'room', code: roomCode() } : { route: 'home' },
  )
  const generation = useRef(0),
    token = generation.current
  const account = useRef<HTMLDialogElement>(null)
  const home = ['home', 'history'].includes(page.route)
  const match = ['competition', 'solo', 'join', 'rooms', 'room', 'create'].includes(page.route)
  const [draft, reset] = useState(0)
  function profile() {
    clear()
    reset((n) => n + 1)
    account.current?.showModal()
  }
  useLayoutEffect(() => {
    document.body.classList.add('signed')
    return () => {
      generation.current++
      document.body.classList.remove('signed')
    }
  }, [])
  const go: Go = (route, params) => {
    if (token !== generation.current || !canLeave()) return
    generation.current++
    history.replaceState(null, '', route === 'room' ? '/?room=' + params?.code : '/')
    set({ route, ...params })
    document.getElementById('arena')?.scrollTo(0, 0)
  }
  return (
    <>
      <div
        id="arena"
        onErrorCapture={(e) => {
          const t = e.target
          if (t instanceof HTMLImageElement && t.getAttribute('src') !== fallback) t.src = fallback
        }}
        onClick={(e) => {
          const target = (e.target as Element).closest<HTMLElement>('[data-go]')?.dataset.go
          if (target === 'profile') profile()
          else if (target) go(target as Route)
        }}
      >
        <header>
          <button className="logo" data-go="home" aria-label="Rebirth for you 首页">
            <img src="/logo_sp.png" alt="Rebirth for you" />
          </button>
          <nav>
            <button className={home ? 'active' : ''} data-go="home">
              <Icon id="home" />
              首页
            </button>
            <button className={match ? 'active' : ''} data-go="competition">
              <Icon id="fight" />
              比赛
            </button>
            <button className={!home && !match ? 'active' : ''} data-go="hub">
              <Icon id="cards" />
              卡组构筑
            </button>
          </nav>
          <button id="player" onClick={profile}>
            <b>{user.avatar || Array.from(user.username)[0]}</b>
            <span>{user.username}</span>
          </button>
        </header>
        <Workspace key={token} page={page} go={go} refresh={refresh} />
        <div id="toast" role="status" />
      </div>
      <dialog id="account" ref={account}>
        <form method="dialog">
          <button aria-label="关闭" className="close">
            ×
          </button>
        </form>
        <div id="profile">
          <div className="label">PLAYER PROFILE</div>
          <h1 id="name">{user.username}</h1>
          <p id="identity">
            {
              {
                email: '邮箱账号',
                local: '本地体验',
                google: 'Google',
                discord: 'Discord',
              }[user.provider]
            }{' '}
            · UID {user.uid}
          </p>
          <div id="stats">
            {Object.entries({
              积分: user.score,
              胜场: user.wins,
              总场数: user.totalMatches,
              卡组: user.deckCount,
            }).map(([label, value]) => (
              <div key={label}>
                <strong>{value}</strong>
                {label}
              </div>
            ))}
          </div>
          <Profile key={draft} user={user} refresh={refresh} />
          <button id="logout" disabled={busy} onClick={logout}>
            退出登录
          </button>
        </div>
        <div id="logoutError" role="alert">
          {error}
        </div>
      </dialog>
    </>
  )
}

function Profile({ user, refresh }: Pick<Props, 'user' | 'refresh'>) {
  const [avatar, pick] = useState(user.avatar || ''),
    [notice, say] = useState(''),
    [busy, pending] = useState(false)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const username = new FormData(e.currentTarget).get('username')
    pending(true)
    try {
      await request('profile', 'PUT', { username, avatar })
      await refresh()
      say('资料已保存')
    } catch (err) {
      say(err instanceof Error ? err.message : '保存失败')
    } finally {
      pending(false)
    }
  }
  return (
    <form className="personal" onSubmit={save}>
      <label>
        昵称
        <input name="username" required defaultValue={user.username} placeholder="1–16 个字符" />
      </label>
      <small>1–16 个字符，可用文字、数字、空格和 _ · . -</small>
      <div aria-label="选择头像" role="group">
        {['', '🐱', '🐶', '🐰', '🦊', '🐼', '🐧', '🐯', '🐸'].map((a) => (
          <button type="button" key={a} aria-pressed={avatar === a} onClick={() => pick(a)}>
            {a || '默认'}
          </button>
        ))}
      </div>
      <button disabled={busy}>{busy ? '保存中…' : '保存资料'}</button>
      <span role="status">{notice}</span>
    </form>
  )
}
