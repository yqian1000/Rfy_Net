import { matchMaker, Room, type Client } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import type { Server, IncomingMessage } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import type { Player, TableInfo, RoomMessage, RoomPhase, RoomMode } from '@rfy/contracts'
import { current, db } from './store.ts'
import { practiceDeck, readBody } from './decks.ts'
import { advance, startMatch, snapshot, type Command } from './match.ts'
import type { Game, Definition } from './game.ts'
import { beginMatch, record, recorded, transaction, history } from './archive.ts'

type Seat = { uid: number; name: string; cards?: Definition[]; offlineSince?: number }
type Table = {
  name: string
  code: string
  mode: RoomMode
  private: boolean
  seats: Seat[]
  game?: Game
  phase: RoomPhase
}
type Ticket = { code: string; session: string }
type Connection = { client: Client; session: string }
type Frames = ReturnType<typeof advance>['frames']
const sockets = new Map<string, Map<number, Connection>>()
const grace = 90000
db.exec(`
CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY,phase TEXT NOT NULL,data TEXT NOT NULL,updated INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS room_events(seq INTEGER PRIMARY KEY,code TEXT NOT NULL,uid INTEGER,kind TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS room_activity ON rooms(phase,updated);
CREATE INDEX IF NOT EXISTS room_timeline ON room_events(code,seq);
`)
function read(code: string): Table {
  const row = db.prepare('SELECT data FROM rooms WHERE code=?').get(code)
  if (!row) throw Error('房间不存在')
  return JSON.parse(String(row.data))
}
function save(r: Table, uid: number | null, kind: string) {
  const now = Date.now()
  db.prepare(
    'INSERT INTO rooms VALUES(?,?,?,?) ON CONFLICT(code) DO UPDATE SET data=excluded.data,phase=excluded.phase,updated=excluded.updated',
  ).run(r.code, r.phase, JSON.stringify(r), now)
  db.prepare('INSERT INTO room_events(code,uid,kind,at) VALUES(?,?,?,?)').run(r.code, uid, kind, now)
}
function info(r: Table, uid: number): TableInfo {
  const { name, code, mode, phase } = r
  return {
    name,
    code,
    mode,
    phase,
    private: r.private,
    mine: r.seats.some((s) => s.uid === uid),
    seats: r.seats.map((s) => ({
      name: s.name,
      online: sockets.get(code)?.has(s.uid) ?? false,
      ready: !!s.cards,
      offlineSince: s.offlineSince,
    })),
  }
}
function allowed(r: Table, user: Player) {
  const member = r.seats.some((s) => s.uid === user.uid)
  if (
    r.phase === 'closed' ||
    (!member && (r.mode === 'cpu' || r.seats.length >= 2 || r.phase !== 'waiting'))
  )
    throw Error('房间已关闭或没有空位')
}
function create(
  user: Pick<Player, 'uid' | 'username'>,
  name: string,
  mode: RoomMode,
  hidden: boolean,
  game?: Game,
) {
  const code = randomBytes(6).toString('hex').toUpperCase()
  const r: Table = {
    code,
    name,
    mode,
    private: hidden || mode === 'cpu',
    seats: [{ uid: user.uid, name: user.username, offlineSince: Date.now() }],
    phase: game ? (game.result ? 'finished' : 'playing') : 'waiting',
    game,
  }
  if (game) beginMatch(game, user.uid, null, code)
  save(r, user.uid, 'create')
  return info(r, user.uid)
}
function publish(r: Table, by?: Client, requestId?: string, frames?: Frames) {
  for (const [uid, { client, session }] of sockets.get(r.code) ?? []) {
    const seat = r.seats.findIndex((s) => s.uid === uid)
    if (seat < 0 || current(session)?.uid !== uid) {
      client.leave()
      continue
    }
    client.send('state', {
      table: info(r, uid),
      seat,
      requestId: by === client ? requestId : undefined,
      game: r.game ? snapshot(r.game, seat, frames?.[seat]) : null,
    })
  }
}
function start(r: Table) {
  const [a, b] = r.seats
  const game = startMatch([a.cards!, b?.cards ?? a.cards!])
  r.game = game
  r.phase = 'playing'
  beginMatch(game, a.uid, b?.uid ?? null, r.code)
}
function run(r: Table, seat: number, command: Command, id: string) {
  if (!r.game || command.id !== r.game.id) throw Error('对局已改变')
  const seen = recorded(command.id, seat, id)
  if (seen) {
    if (seen.payload !== JSON.stringify(command)) throw Error('请求编号重复')
    return
  }
  const result = advance(r.game, seat, command, r.mode === 'cpu')
  r.game = result.game
  if (r.game.result) r.phase = 'finished'
  record(r.game, result.steps, id)
  return result.frames
}
function handle(r: Table, user: Player, m: RoomMessage) {
  const seat = r.seats.findIndex((s) => s.uid === user.uid)
  if (seat < 0 || r.phase === 'closed') throw Error('房间不可用')
  const member = r.seats[seat]
  let frames: Frames | undefined
  if (m.op === 'act') {
    const a = m.action
    if (
      !a ||
      typeof a.id !== 'string' ||
      !Number.isSafeInteger(a.version) ||
      (!a.concede && !Number.isSafeInteger(a.index))
    )
      throw Error('无效行动')
    if (r.mode === 'duel' && !a.concede && r.seats.some((s) => s.offlineSince))
      throw Error('等待对手重新连接')
    const command: Command = {
      id: a.id,
      version: a.version,
      index: a.index,
      payment: a.payment,
      concede: a.concede === true,
    }
    frames = run(r, seat, command, m.requestId)
    if (!frames) return
  } else if (m.op === 'leave') {
    if (r.phase === 'playing') throw Error('对局进行中，请先认输')
    if (seat === 0) r.phase = 'closed'
    else r.seats.splice(seat, 1)
  } else if (r.phase === 'waiting' && m.op === 'cancel') delete member.cards
  else if (r.phase === 'waiting' && m.op === 'ready') {
    if (!Number.isSafeInteger(m.version)) throw Error('请选择已保存的卡组')
    const cards = practiceDeck(user.uid, m.deck!, m.version)
    startMatch([cards, cards]) // check starter and numeric fields before locking the deck
    member.cards = cards
    if (r.mode === 'cpu' || (r.seats.length === 2 && r.seats.every((s) => s.cards && !s.offlineSince)))
      start(r)
  } else throw Error('当前操作不可用')
  save(r, user.uid, r.phase === 'finished' ? 'finish' : m.op)
  return frames
}
class TableRoom extends Room {
  code = ''
  peers = new Map<number, Connection>()
  onCreate({ code }: Ticket) {
    this.code = code
    sockets.set(code, this.peers)
    this.onMessage('command', (client, m: RoomMessage) => {
      try {
        const connection = [...this.peers.values()].find((p) => p.client === client)
        const user = connection && current(connection.session)
        if (!user) throw Error('登录已失效')
        if (!m || typeof m.requestId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(m.requestId))
          throw Error('请求格式错误')
        const r = read(code)
        if (m.op === 'sync') {
          publish(r, client, m.requestId)
          return
        }
        const frames = transaction(() => handle(r, user, m))
        if (m.op === 'leave') client.send('left', {})
        publish(r, client, m.requestId, frames)
      } catch (e) {
        client.send('failure', {
          requestId: m?.requestId,
          message: e instanceof Error ? e.message : '操作失败',
        })
      }
    })
  }
  onAuth(_client: Client, { session, code }: Ticket) {
    const user = current(session)
    if (!user || code !== this.code) throw Error('请重新登录')
    allowed(read(code), user)
    return user
  }
  onJoin(client: Client, { session }: Ticket) {
    const user = current(session)
    if (!user) throw Error('请重新登录')
    const r = read(this.code)
    allowed(r, user)
    const seat = r.seats.find((s) => s.uid === user.uid)
    if (!seat) r.seats.push({ name: user.username, uid: user.uid })
    else delete seat.offlineSince
    const previous = this.peers.get(user.uid)
    this.peers.set(user.uid, { client, session })
    previous?.client.leave(4001)
    save(r, user.uid, seat ? 'reconnect' : 'join')
    publish(r)
  }
  onLeave(client: Client) {
    const pair = [...this.peers].find(([, p]) => p.client === client)
    if (!pair) return
    const [uid] = pair
    this.peers.delete(uid)
    const r = read(this.code)
    const seat = r.seats.find((s) => s.uid === uid)
    if (!seat || r.phase === 'closed' || r.phase === 'finished') return
    seat.offlineSince = Date.now()
    if (r.phase === 'waiting') delete seat.cards
    save(r, uid, 'disconnect')
    publish(r)
  }
  onDispose() {
    if (sockets.get(this.code) === this.peers) sockets.delete(this.code)
  }
}
function active() {
  return db
    .prepare("SELECT data FROM rooms WHERE phase IN ('waiting','playing') ORDER BY updated DESC")
    .all()
    .map((row) => JSON.parse(String(row.data)) as Table)
}
function sweep() {
  for (const r of active()) {
    if (r.mode === 'cpu') continue
    const seat = r.seats.findIndex((s) => s.offlineSince && Date.now() - s.offlineSince >= grace)
    if (seat < 0) continue
    transaction(() => {
      if (r.phase === 'playing') {
        const all = r.seats.every((s) => s.offlineSince)
        if (all && r.seats.some((s) => Date.now() - s.offlineSince! < grace)) return
        run(
          r,
          seat,
          { id: r.game!.id!, version: r.game!.version, expiry: all ? 'abandoned' : 'offline' },
          randomUUID(),
        )
      } else if (seat === 0) r.phase = 'closed'
      else r.seats.splice(seat, 1)
      save(r, null, 'timeout')
    })
    publish(r)
  }
}
// Legacy snapshots have no trustworthy earlier event stream. Keep the old row as a backup.
function migratePractice() {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='practice'").get()) return
  db.exec(
    'CREATE TABLE IF NOT EXISTS imported_practice(uid INTEGER PRIMARY KEY,code TEXT UNIQUE) STRICT',
  )
  const rows = db
    .prepare(
      'SELECT p.uid,p.state FROM practice p LEFT JOIN imported_practice i ON i.uid=p.uid WHERE i.uid IS NULL',
    )
    .all()
  for (const row of rows) {
    const uid = Number(row.uid)
    const user = db.prepare('SELECT username FROM users WHERE uid=?').get(uid)
    if (!user) continue
    transaction(() => {
      const game: Game = JSON.parse(String(row.state))
      game.id ??= randomUUID()
      const { code } = create(
        { uid, username: String(user.username) },
        '旧练习 · 第 ' + game.turn + ' 回合',
        'cpu',
        true,
        game,
      )
      db.prepare('UPDATE matches SET room=? WHERE id=?').run(code, game.id)
      if (game.result)
        db.prepare('INSERT OR IGNORE INTO archives(id,final) VALUES(?,?)').run(
          game.id,
          JSON.stringify(game),
        )
      db.prepare('INSERT INTO imported_practice VALUES(?,?)').run(uid, code)
    })
  }
}
export async function attachRooms(server: Server) {
  migratePractice()
  await matchMaker.setup()
  new WebSocketTransport({ server, maxPayload: 8192 })
  matchMaker.defineRoomType('battle', TableRoom).filterBy(['code'])
  await matchMaker.accept()
  for (const r of active()) {
    for (const s of r.seats) {
      s.offlineSince = Date.now()
      if (r.phase === 'waiting') delete s.cards
    }
    save(r, null, 'restart')
  }
  setInterval(() => {
    try {
      sweep()
    } catch (e) {
      console.error('房间检查失败', e)
    }
  }, 3000).unref()
}
export async function rooms(
  req: IncomingMessage,
  url: URL,
  session: string,
  json: (status: number, data: unknown) => void,
) {
  const user = current(session)
  if (!user) return json(401, { error: '请重新登录' })
  const { pathname, searchParams } = url
  if (req.method === 'GET' && pathname === '/api/rooms') {
    const query = searchParams.get('q')?.trim().toLowerCase() || ''
    return json(
      200,
      active()
        .map((r) => info(r, user.uid))
        .filter(
          (t) =>
            (t.mine || !t.private) &&
            [t.code, t.name, ...t.seats.map((s) => s.name)].some((v) => v.toLowerCase().includes(query)),
        ),
    )
  }
  if (req.method === 'GET' && pathname === '/api/matches') {
    const rows = db
      .prepare(
        'SELECT m.id,m.a,m.room,a.ended,a.final FROM matches m JOIN archives a ON m.id=a.id WHERE m.a=? OR m.b=? ORDER BY ended DESC LIMIT 50',
      )
      .all(user.uid, user.uid)
    return json(
      200,
      rows.map((row) => {
        const g: Game = JSON.parse(String(row.final))
        return {
          id: g.id,
          code: row.room,
          ended: row.ended,
          turn: g.turn,
          result: snapshot(g, row.a === user.uid ? 0 : 1).result,
        }
      }),
    )
  }
  if (req.method === 'GET' && pathname.startsWith('/api/matches/')) {
    const id = pathname.split('/').at(-1)!
    const row = db
      .prepare(
        'SELECT m.a FROM matches m JOIN archives x ON x.id=m.id WHERE m.id=? AND (m.a=? OR m.b=?)',
      )
      .get(id, user.uid, user.uid)
    if (!row) return json(404, { error: '找不到对局' })
    const { initial, actions } = history(id)
    const seat = row.a === user.uid ? 0 : 1
    let g = initial
    const timeline = [snapshot(g, seat)]
    for (const step of actions) {
      g = advance(g, step.seat, step.command, false).game
      timeline.push(snapshot(g, seat))
    }
    return json(200, timeline)
  }
  if (req.method !== 'POST') return json(405, { error: 'method' })
  const body = await readBody(req)
  try {
    if (pathname === '/api/rooms') {
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      if (!name || name.length > 32 || !['cpu', 'duel'].includes(body.mode))
        throw Error('请输入房间名称并选择模式')
      return json(200, create(user, name, body.mode, body.private === true))
    }
    if (pathname === '/api/rooms/join') {
      const code = String(body?.code ?? '').toUpperCase()
      allowed(read(code), user)
      return json(200, await matchMaker.joinOrCreate('battle', { code, session }))
    }
    return json(404, { error: '接口不存在' })
  } catch (e) {
    return json(400, { error: e instanceof Error ? e.message : '加入失败' })
  }
}
