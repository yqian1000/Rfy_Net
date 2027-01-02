import { useEffect, useLayoutEffect, useState, useRef, type FormEvent } from 'react'
import { Client, type Room } from '@colyseus/sdk'
import type { TableInfo, Deck, RoomMessage, RoomAction } from '@rfy/contracts'
import { request, art, esc, tip } from '../public/arena.ts'
import { apiOrigin } from '../public/api.ts'
import { practice } from '../public/practice.ts'
import { Icon } from './visuals.tsx'
import { Support } from './Support.tsx'

type Props = {
  route: 'solo' | 'join' | 'rooms' | 'room' | 'create' | 'history'
  online?: number
  code?: string
  open: (code: string) => void
}
import type { Game } from '../public/board.ts'
type State = {
  table: TableInfo
  game: Game | null
  seat: number
  requestId?: string
}
type Stored = Deck & { id: number; errors: string[] }
const message = (e: unknown) => (e instanceof Error ? e.message : '连接失败')
export const roomCode = () => new URLSearchParams(location.search).get('room')?.toUpperCase() || undefined
function Heading({ title, back = 'competition' }: { title: string; back?: string }) {
  return (
    <div className="heading">
      <button aria-label="返回" data-go={back}>
        <Icon id="back" />
      </button>
      <h1>{title}</h1>
    </div>
  )
}
function Matchmaking({ open, online, solo = false }: Pick<Props, 'open' | 'online'> & { solo?: boolean }) {
  const [error, fail] = useState('')
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (solo || error) return
    const start = Date.now()
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [solo, error])
  const duration = [Math.floor(elapsed / 60), elapsed % 60].map((n) => String(n).padStart(2, '0')).join(':')
  useEffect(() => {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    window.addEventListener('pagehide', cancel)
    async function enter() {
      while (!controller.signal.aborted) {
        const room: TableInfo | null = await request(
          solo ? 'rooms' : 'rooms/match',
          'POST',
          solo ? { mode: 'cpu', name: '单机测试' } : {},
          controller.signal,
        )
        if (room) {
          if (!controller.signal.aborted) open(room.code)
          return
        }
      }
    }
    enter().catch((e) => {
      if (!controller.signal.aborted) fail(message(e))
    })
    return () => {
      cancel()
      window.removeEventListener('pagehide', cancel)
    }
  }, [solo])
  return (
    <section className="shelf roomPage narrow">
      <Heading title={solo ? '单机测试' : '匹配模式'} />
      <div className="roomBox matchWait">
        {!solo && !error && (
          <div className="matchIcon">
            <Icon id="fight" />
          </div>
        )}
        <h2 role="status">{error || (solo ? '正在创建房间…' : '正在匹配对手…')}</h2>
        {!solo && !error && (
          <>
            <dl className="matchStats">
              <div>
                <dt>当前在线人数</dt>
                <dd data-online>{online ?? '—'}</dd>
              </div>
              <div>
                <dt>等待时间</dt>
                <dd role="timer">{duration}</dd>
              </div>
            </dl>
            <small>匹配成功后自动进入房间，离开此页将取消匹配。</small>
          </>
        )}
        <button data-go="competition">{error || solo ? '返回' : '取消匹配'}</button>
      </div>
    </section>
  )
}
function Create({ open }: Pick<Props, 'open'>) {
  const [busy, pending] = useState(false),
    [error, fail] = useState('')
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    pending(true)
    try {
      const table: TableInfo = await request('rooms', 'POST', {
        name: data.get('name'),
        mode: 'duel',
        private: data.has('private'),
        turnSeconds: Number(data.get('turnSeconds')),
      })
      open(table.code)
    } catch (e) {
      fail(message(e))
      pending(false)
    }
  }
  return (
    <section className="shelf roomPage narrow">
      <Heading title="创建房间" />
      <form className="roomBox roomForm" onSubmit={create}>
        <label>
          房间名称
          <input name="name" required maxLength={32} defaultValue="一起对战吧" />
        </label>
        <label className="roomCheck">
          <input name="private" type="checkbox" />
          私密房间 · 仅通过房间号或链接加入
        </label>
        <label>每回合时限（秒）
          <input name="turnSeconds" type="number" required min={1} max={86400} defaultValue={600} />
        </label>
        <button className="primary" disabled={busy}>
          创建并进入
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  )
}

type Send = (m: Omit<RoomMessage, 'requestId'>) => Promise<State>
function Board({ state, send }: { state: State; send: Send }) {
  const host = useRef<HTMLDivElement>(null)
  const update = useRef<(g: Game) => void>(null)
  const first = useRef(state.game!)
  const [finished, finish] = useState(false)
  const [support, setSupport] = useState<Parameters<typeof Support>[0]['launch']>({})
  const deadline = state.table.deadline
  const mine = state.game?.actor === 0
  useEffect(() => {
    function updateClock() {
      const clock = host.current?.querySelector<HTMLElement>('.matchClock')
      if (!clock) return
      clock.hidden = !deadline
      if (deadline) {
        const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
        clock.textContent = (mine ? '我方 ' : '对方 ') + seconds + ' 秒'
        clock.dataset.urgent = String(seconds <= 15)
      }
    }
    updateClock()
    const timer = setInterval(updateClock, 250)
    return () => clearInterval(timer)
  }, [deadline, mine])
  useLayoutEffect(() => {
    const node = host.current!
    const done = () => finish(true)
    node.addEventListener('match-finished', done)
    return () => node.removeEventListener('match-finished', done)
  }, [])
  useLayoutEffect(() => {
    let live = true,
      dispose: (() => void) | undefined
    const action = async (data: RoomAction) => (await send({ op: 'act', action: data })).game
    practice(
      host.current!,
      { request: action, art, esc, tip, active: () => live },
      {
        saved: first.current,
        support: (game) => setSupport({ context: {
          id: game.id, version: game.version, canReport: state.table.mode === 'duel',
        } }),
        listen: (fn: (g: Game) => void) => {
          update.current = fn
        },
      },
    )
      .then((stop) => {
        if (live) dispose = stop
        else stop?.()
      })
      .catch((e) => {
        if (live) tip(message(e))
      })
    return () => {
      live = false
      dispose?.()
    }
  }, [])
  useEffect(() => {
    if (state.game && (!state.requestId || state.table.phase === 'closed')) update.current?.(state.game)
  }, [state])
  return (
    <>
      <div ref={host} className="practice" />
      <Support launch={support} />
      {finished && state.game?.result && <MatchResult state={state} send={send} />}
    </>
  )
}
function MatchResult({ state, send }: { state: State; send: Send }) {
  const { table, seat } = state,
    game = state.game!,
    { winner, reason, doubleLoss } = game.result!
  const [error, fail] = useState(''),
    [busy, pending] = useState(false)
  const win = winner === 0,
    draw = winner < 0 && !doubleLoss
  const me = table.seats[seat],
    other = table.seats[1 - seat]
  const available = table.phase === 'finished' && winner >= 0 && (table.mode === 'cpu' || other?.online)
  const detail = draw || doubleLoss ? reason : (win ? '对手' : '我方') + (reason === '断线超时' ? '掉线超时' : reason)
  async function vote(op: 'rematch' | 'decline') {
    pending(true)
    fail('')
    try {
      await send({ op, matchId: game.id })
    } catch (e) {
      fail(message(e))
    } finally {
      pending(false)
    }
  }
  const modal = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = modal.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={modal}
      onCancel={(e) => e.preventDefault()}
      className="outcome"
      role="dialog"
      aria-modal="true"
      aria-label="对局结果"
    >
      <div className={'goTitle ' + (win ? 'won' : 'lost')}>
        <strong>
          {draw ? (
            'No Contest'
          ) : (
            <>
              You <em>{win ? 'Win' : 'Lose'}</em>
            </>
          )}
        </strong>
      </div>
      <div className="resultBody">
        <h2>
          {draw ? '未计胜负' : win ? '胜利' : '败北'} · {detail}
        </h2>
        {game.players.map((p, i) => (
          <p key={i}>
            {i ? '对手' : '我方'}　退场区 {p.retire.length} 张　卡组剩余 {p.deck} 张
          </p>
        ))}
        <div role="status">
          {error ||
            (me.rematch
              ? '等待对手同意…'
              : other?.rematch
                ? '对手邀请你使用原卡组再来一局'
                : table.phase === 'closed'
                  ? '房间已关闭'
                  : other && !other.online
                    ? '对手已离开'
                    : '')}
        </div>
        <div className="resultActions">
          <button data-go="competition" autoFocus>
            返回比赛
          </button>
          <Support match={{ id: game.id, version: game.version, canReport: table.mode === 'duel' }} />
          {available && !me.rematch && (
            <button className="primary" disabled={busy} onClick={() => vote('rematch')}>
              {other?.rematch ? '同意再来一局' : '再来一局'}
            </button>
          )}
          {available && (me.rematch || other?.rematch) && (
            <button disabled={busy} onClick={() => vote('decline')}>
              {me.rematch ? '取消邀请' : '拒绝'}
            </button>
          )}
        </div>
      </div>
    </dialog>
  )
}
function Table({ code }: { code: string }) {
  const [state, receive] = useState<State>(),
    [error, fail] = useState(''),
    [notice, notify] = useState('正在连接房间…')
  const [decks, load] = useState<Stored[]>([]),
    [selected, choose] = useState(0),
    [busy, pending] = useState(false)
  const [reload, retry] = useState(0)
  const link = location.origin + '/?room=' + code
  const transport = useRef<Send>(null)
  useEffect(() => {
    let live = true,
      room: Room | undefined,
      timer: number
    const jobs = new Map<string, (state?: State, msg?: string) => void>()
    function reset() {
      for (const job of jobs.values()) job(undefined, '连接已中断')
      transport.current = null
    }
    async function connect() {
      try {
        const ticket = await request('rooms/join', 'POST', { code })
        if (!live) return
        const channel = await new Client(apiOrigin).consumeSeatReservation(ticket)
        if (!live) {
          channel.leave()
          return
        }
        room = channel
        channel.reconnection.enabled = false
        const send: Send = (m) =>
          new Promise((resolve, reject) => {
            const requestId = crypto.randomUUID()
            const timeout = window.setTimeout(() => {
              jobs.get(requestId)?.(undefined, '房间响应超时')
              channel.leave()
            }, 12000)
            jobs.set(requestId, (s, err) => {
              clearTimeout(timeout)
              jobs.delete(requestId)
              if (s) resolve(s)
              else reject(Error(err))
            })
            channel.send('command', { ...m, requestId })
          })
        transport.current = send
        channel.onMessage('state', (s: State) => {
          if (!live) return
          if (s.requestId) jobs.get(s.requestId)?.(s)
          receive(s)
          notify('')
        })
        channel.onMessage('failure', ({ requestId, message }) => jobs.get(requestId)?.(undefined, message))
        channel.onMessage('left', () => {
          if (live) location.replace('/')
        })
        channel.onLeave((code) => {
          if (!live) return
          reset()
          if (code === 4003) {
            location.reload()
            return
          }
          if (code === 4001) {
            notify('此账号已在其他页面进入房间')
            return
          }
          notify('连接中断，正在重新加入…')
          timer = window.setTimeout(connect, 1800)
        })
        await send({ op: 'sync' })
      } catch (e) {
        if (!live) return
        notify(message(e))
        if (e instanceof TypeError) timer = window.setTimeout(connect, 3000)
      }
    }
    connect()
    request('decks')
      .then((d: Stored[]) => {
        if (live) {
          load(d)
          choose(d.find((x) => !x.errors.length)?.id || 0)
        }
      })
      .catch((e: unknown) => {
        if (live) fail(message(e))
      })
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) retry((n) => n + 1)
    }
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('pageshow', restore)
      live = false
      clearTimeout(timer)
      reset()
      room?.leave()
    }
  }, [code, reload])
  const send: Send = (m) => (transport.current ? transport.current(m) : Promise.reject(Error('请重新连接')))
  async function submit(op: 'ready' | 'cancel' | 'leave') {
    pending(true)
    fail('')
    try {
      await send({
        op,
        deck: selected,
        version: decks.find((d) => d.id === selected)?.version,
      })
    } catch (e) {
      fail(message(e))
    } finally {
      pending(false)
    }
  }
  const leaveDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (notice || !state?.game || state.table.phase !== 'playing') return
    const dialog = leaveDialog.current!
    function leave(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest('[data-go]')) return
      event.stopPropagation()
      event.preventDefault()
      if (!dialog.open) dialog.showModal()
    }
    document.addEventListener('click', leave, true)
    return () => {
      document.removeEventListener('click', leave, true)
      dialog.close()
    }
  }, [notice, state?.game?.id, state?.table.phase])
  if (notice || !state || (state.table.phase === 'closed' && !state.game?.result))
    return (
      <section className="shelf roomPage narrow">
        <Heading title="对战房间" />
        <div className="roomBox roomForm">
          <p role="status">{notice || '房间已关闭'}</p>
          <button onClick={() => retry((n) => n + 1)}>重新连接</button>
          <button data-go="competition">返回比赛</button>
        </div>
      </section>
    )
  const { table, seat, game } = state
  const unsupported = decks.find((deck) => deck.id === selected)?.unsupportedEffects ?? []
  const self = table.seats[seat]
  const cpu = table.mode === 'cpu'
  if (game)
    return (
      <>
        <Board key={game.id} state={state} send={send} />
        <dialog className="matchConfirm" aria-label="确认离开对局" ref={leaveDialog}>
          <h2>离开对局？</h2>
          <p>离开房间将立即判负并关闭房间。</p>
          <form method="dialog" className="abilityButtons">
            <button autoFocus>取消</button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                leaveDialog.current!.close()
                transport.current?.({ op: 'leave', matchId: game.id }).catch((e) => tip(message(e)))
              }}
            >
              确认离开
            </button>
          </form>
        </dialog>
        {!game.result && !cpu && table.seats.some((s) => !s.online) && (
          <div className="roomOffline" role="status">
            对手掉线，计时已暂停，等待重连
          </div>
        )}
      </>
    )
  return (
    <section className="shelf roomPage narrow">
      <Heading title={table.name} />
      <div className="roomBox roomForm">
        <div className="roomActions">
          <strong>{cpu ? '单机测试' : table.private ? '邀请房' : '双人对战'}</strong>
          <code>{code}</code>
        </div>
        {!cpu && (
          <div className="roomShare">
            <input aria-label="邀请链接" value={link} readOnly onFocus={(e) => e.target.select()} />
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link)
                  tip('已复制邀请链接')
                } catch {
                  window.prompt('请复制邀请链接', link)
                }
              }}
            >
              分享房间
            </button>
          </div>
        )}
        <div className="roomSeats">
          {[0, 1].map((i) => (
            <div key={i}>
              <small>
                {i === 0 ? '房主' : cpu ? '电脑' : '对手'}
                {i === seat ? ' · 我' : ''}
              </small>
              <h2>{table.seats[i]?.name || (cpu ? '电脑玩家' : '等待加入')}</h2>
              <span>
                {cpu && i
                  ? '自动准备'
                  : !table.seats[i]
                    ? '空位'
                    : !table.seats[i].online
                      ? '离线'
                      : table.seats[i].ready
                        ? '已准备'
                        : '未准备'}
              </span>
            </div>
          ))}
        </div>
        <label>
          出战卡组
          <select
            disabled={busy || self.ready}
            value={selected}
            onChange={(e) => choose(Number(e.target.value))}
          >
            {!selected && <option value={0}>请先完成一套卡组</option>}
            {decks.map((d) => (
              <option
                key={d.id}
                className={d.unsupportedEffects?.length ? 'unfinished' : ''}
                value={d.id}
                disabled={!!d.errors.length}
              >
                {d.name}
                {d.errors.length ? '（未完成）' : ''}
              </option>
            ))}
          </select>
        </label>
        {unsupported.length > 0 && (
          <details>
            <summary>本卡组有 {unsupported.length} 种卡暂不支持卡效，点击查看卡号</summary>
            <p style={{ overflowWrap: 'anywhere' }}>{unsupported.join('、')}</p>
          </details>
        )}
        <p>
          双方主卡全部属于 VA、DJ 或 TH 时启用卡效，伙伴不限系列。含未支持的主卡时整局关闭卡效。
          {!cpu && '双方准备后开始，掉线保留座位 90 秒。'}
          {table.turnSeconds && '每次决策最多 120 秒，每回合最多 ' + table.turnSeconds + ' 秒。'}
        </p>
        {error && <p role="alert">{error}</p>}
        {selected ? (
          <button
            data-ready
            className="primary"
            disabled={busy}
            onClick={() => submit(self.ready ? 'cancel' : 'ready')}
          >
            {self.ready ? '取消准备' : cpu ? '开始测试' : '准备'}
          </button>
        ) : (
          <button data-go="hub">前往卡组构筑</button>
        )}
        <button
          disabled={busy}
          onClick={() => {
            if (confirm('确认退出房间？')) submit('leave')
          }}
        >
          退出房间
        </button>
      </div>
    </section>
  )
}
function History() {
  const [matches, set] = useState<(Game & { code: string; ended: number; canReport?: boolean })[]>([]),
    [timeline, show] = useState<Game[]>([]),
    [step, seek] = useState(0),
    [error, fail] = useState('')
  useEffect(() => {
    request('matches')
      .then(set)
      .catch((e: unknown) => fail(message(e)))
  }, [])
  const g = timeline[step]
  return (
    <section className="shelf roomPage narrow">
      <Heading title="对局记录" back="home" />
      {error && <p role="alert">{error}</p>}
      {g ? (
        <div className="roomBox roomForm">
          <h2>
            第 {g.turn} 回合 · 第 {step + 1} / {timeline.length} 步
          </h2>
          <input
            aria-label="回放进度"
            type="range"
            min={0}
            max={timeline.length - 1}
            value={step}
            onChange={(e) => seek(Number(e.target.value))}
          />
          {g.events.slice(-12).map((event, i) => (
            <p key={i}>
              T{event.turn} · {event.seat ? '对手' : '我方'}　{event.text}
            </p>
          ))}
          <button onClick={() => show([])}>返回列表</button>
          <Support match={{ id: g.id, version: g.version, canReport: matches.some((m) => m.id === g.id && m.canReport) }} />
        </div>
      ) : matches.length ? (
        matches.map((m) => (
          <article className="roomBox roomActions" key={m.id}>
            <div>
              <strong>
                {m.result?.winner === 0 ? '胜利' : m.result?.winner === 1 || m.result?.doubleLoss ? '败北' : '未计胜负'} ·{' '}
                {m.result?.reason}
              </strong>
              <p>
                {new Date(m.ended * 1000).toLocaleString()} · {m.turn} 回合 · {m.code}
              </p>
            </div>
            <button
              onClick={async () => {
                try {
                  const frames = await request('matches/' + m.id)
                  seek(frames.length - 1)
                  show(frames)
                } catch (e) {
                  fail(message(e))
                }
              }}
            >
              回顾对局
            </button>
          </article>
        ))
      ) : (
        <p className="roomBox">暂无已结束的对局。</p>
      )}
    </section>
  )
}
export function Rooms({ route, open, code, online }: Props) {
  if (route === 'join') return <Join open={open} />
  if (route === 'solo') return <Matchmaking open={open} solo />
  if (route === 'create') return <Create open={open} />
  if (route === 'history') return <History />
  if (route === 'room' && code) return <Table code={code} />
  return <Matchmaking open={open} online={online} />
}

function Join({ open }: Pick<Props, 'open'>) {
  const [rooms, setRooms] = useState<TableInfo[]>([])
  useEffect(() => {
    const controller = new AbortController()
    request('rooms', 'GET', undefined, controller.signal)
      .then((tables: TableInfo[]) => setRooms(tables.filter((table) => table.mine)))
      .catch(() => {
        if (!controller.signal.aborted) fail('无法加载可重连房间，请输入房间号。')
      })
    return () => controller.abort()
  }, [])
  const [error, fail] = useState('')
  return (
    <section className="shelf roomPage narrow">
      <Heading title="对局接入" back="competition" />
      {rooms.length > 0 && (
        <div className="roomBox roomForm">
          {rooms.map((room) => (
            <button key={room.code} onClick={() => open(room.code)}>
              重新连接 · {room.name} · {room.code}
            </button>
          ))}
        </div>
      )}
      <form
        className="roomBox roomForm"
        onSubmit={(e) => {
          e.preventDefault()
          let code = String(new FormData(e.currentTarget).get('code')).trim()
          try {
            code = new URL(code).searchParams.get('room') || code
          } catch {}
          if (/^[a-f0-9]{12}$/i.test(code)) open(code.toUpperCase())
          else fail('请输入 12 位房间号或有效的邀请链接。')
        }}
      >
        <label>
          房间号或邀请链接
          <input name="code" required />
        </label>
        <button className="primary">加入房间</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  )
}
