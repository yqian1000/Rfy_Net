import { useLayoutEffect, useState, useRef, type FormEvent } from 'react'
import type { Deck, Series, Player } from '@rfy/contracts'
import { canLeave, nextShowcase, paths, request, ruleMessage, tip, art, esc } from '../public/arena.js'
import { Icon, img, fallback } from './visuals.tsx'
import { Editor, type Print } from './Editor.tsx'
import { practice } from '../public/practice.js'

type Route = 'home' | 'hub' | 'new' | 'list' | 'edit' | 'practice' | 'battle'
type Saved = { turn: number; result: unknown }
type Page = { route: Route; source?: Deck; saved?: Saved; start?: number }
type Go = (route: Route, params?: Omit<Page, 'route'>) => void
interface Props {
  user: Player
  refresh: () => void
  logout: () => void
  busy: boolean
  error: string
  clear: () => void
}
function Landing({ hub }: { hub: boolean }) {
  const [cards] = useState<string[]>(nextShowcase)
  const fan = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = fan.current!
    Promise.allSettled([...node.querySelectorAll('img')].map((x) => x.decode())).then(() => {
      if (node.isConnected) node.classList.add('unfolded')
    })
  }, [])
  function menu(id: keyof typeof paths, label: string, sub: string, target?: Route, highlight = false) {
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
      <div className="showcase" ref={fan} aria-hidden="true">
        {cards.map((id) => (
          <img key={id} src={img(id)} alt="" />
        ))}
      </div>
      <div className="menus">
        <div className="eyebrow">RFY NET　 /　 {hub ? 'DECK BUILDER' : 'PLAYER HUB'}</div>
        <h1>{hub ? '卡组构筑' : '对战大厅'}</h1>
        {hub ? (
          <>
            {menu('plus', '新建卡组', '选择系列，开始构筑', 'new', true)}
            {menu('list', '我的卡组列表', '查看和编辑已保存的卡组', 'list')}
          </>
        ) : (
          <>
            {menu('fight', '开始对战', 'AI 练习 · VA 卡片效果', 'practice', true)}
            {menu('cards', '卡组构筑', '管理卡组，搭配你的阵容', 'hub')}
            {menu('rank', '天梯匹配', '挑战赛季排名')}
            {menu('people', '私人房间', '与好友进行对战')}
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
                onClick={() =>
                  go('edit', {
                    source: { title: t.id, name: (t.name + ' 卡组').slice(0, 48), cards: [] },
                  })
                }
              >
                <img loading="lazy" src={img(t.cover)} alt="" />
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
type Stored = Deck & { id: number; errors: string[] }
function Workspace({ page, go, refresh }: { page: Page; go: Go; refresh: () => void }) {
  const [editor, setEditor] = useState<{ prints: Print[]; title: Series }>()
  const host = useRef<HTMLDivElement>(null)
  const { route, source } = page
  const [error, fail] = useState('')
  const [data, loaded] = useState<{ series: Series[]; list: Stored[]; saved?: Saved }>()
  useLayoutEffect(() => {
    const el = host.current!
    let live = true,
      dispose: (() => void) | undefined
    async function load() {
      if (route === 'home' || route === 'hub') return
      if (route === 'battle') {
        const saved = page.start
          ? await request('practice', 'POST', { start: true, deck: page.start })
          : page.saved
        if (!live) return
        if (!saved) throw Error('练习对局不存在')
        const stop = await practice(el, { request, tip, art, esc, active: () => live }, { saved })
        if (!live) stop?.()
        else dispose = stop
        return
      }
      const [series, list, saved, cards] = await Promise.all([
        route === 'practice' ? [] : request('series'),
        route === 'practice' || route === 'list' ? request('decks') : [],
        route === 'practice' ? request('practice') : null,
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
      } else loaded({ series, list, saved })
    }
    load().catch((e) => {
      if (live) fail(e.message)
    })
    return () => {
      live = false
      dispose?.()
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
    if (route === 'home' || route === 'hub') return <Landing hub={route === 'hub'} />
    if (editor && source) return <Editor {...editor} source={source} refresh={refresh} />
    if (route === 'battle') return null
    if (!data) return <p className="waiting">正在加载…</p>
    const { series, list, saved } = data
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
                  <article key={d.id} className={d.errors.length ? 'invalid' : ''}>
                    <button data-edit={i} onClick={() => go('edit', { source: d })}>
                      <img loading="lazy" src={img(d.cards[0]?.[0] || t?.cover)} alt="" />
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
    const ready = list.find((d) => !d.errors.length)
    return (
      <section className="shelf">
        <h1>AI 对战</h1>
        <p>双方使用同一套卡组，分别洗牌。新局主卡全部属于 VA 时启用卡片效果，练习不计战绩。</p>
        <div className="line">
          {saved && (
            <button data-resume onClick={() => go('battle', { saved })}>
              {saved.result ? '查看上局结果' : '继续第 ' + saved.turn + ' 回合'}
            </button>
          )}
          <select aria-label="练习卡组" defaultValue={ready?.id ?? ''}>
            {!ready && (
              <option disabled value="">
                请先完成一套卡组
              </option>
            )}
            {list.map((d) => (
              <option key={d.id} value={d.id} disabled={!!d.errors.length}>
                {d.name}
                {d.errors.length ? '（构筑未完成）' : ''}
              </option>
            ))}
          </select>
          <button
            className="primary"
            data-start
            disabled={!ready}
            onClick={() => {
              if (!saved || saved.result || confirm('新对局会替换当前练习进度，继续吗？'))
                go('battle', { saved, start: Number(host.current!.querySelector('select')!.value) })
            }}
          >
            开始新对局
          </button>
          {!ready && <button data-go="hub">卡组构筑</button>}
        </div>
      </section>
    )
  }
  return (
    <div id="page" ref={host} className={route === 'battle' ? 'practice' : route}>
      {contents()}
    </div>
  )
}
export function Arena({ user, refresh, logout, busy, error, clear }: Props) {
  const [page, set] = useState<Page>({ route: 'home' })
  const generation = useRef(0),
    token = generation.current
  const account = useRef<HTMLDialogElement>(null)
  const home = ['home', 'practice', 'battle'].includes(page.route)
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
          if (target) go(target as Route)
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
            <button className={!home ? 'active' : ''} data-go="hub">
              <Icon id="cards" />
              卡组构筑
            </button>
          </nav>
          <button
            id="player"
            onClick={() => {
              clear()
              account.current?.showModal()
            }}
          >
            <b>{user.username.slice(0, 1)}</b>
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
              { email: '邮箱账号', local: '本地体验', google: 'Google', discord: 'Discord' }[
                user.provider
              ]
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
