import { matchMaker, Room, type Client } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import type { Server, IncomingMessage } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import type { Player, TableInfo, RoomMessage, RoomPhase, RoomMode } from '@rfy/contracts'
import { accountOpen, current, db, heartbeat } from './store.ts'
import { practiceDeck, readBody } from './decks.ts'
import { advance, startMatch, snapshot, type Command } from './match.ts'
import { bot, type Game, type Definition } from './game.ts'
import { beginMatch, record, recorded, transaction, history } from './archive.ts'
import { noteRoom, roomLogs } from './runtime-log.ts'

type Seat = {
  uid: number
  name: string
  rematch?: boolean
  cards?: Definition[]
  deckId?: number
  deckVersion?: number
  offlineSince?: number
}
type Table = {
  name: string
  code: string
  mode: RoomMode
  private: boolean
  seats: Seat[]
  game?: Game
  phase: RoomPhase
  turnSeconds?: number
  clock?: { started: number; spent: number; paused?: number }
}
type Ticket = { code: string; session: string }
type Connection = { client: Client; session: string }
type Frames = ReturnType<typeof advance>['frames']
const sockets = new Map<string, Map<number, Connection>>()
const grace = 90000
const decisionMs = 120000
const defaultTurnSeconds = 600
db.exec(`
CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY,phase TEXT NOT NULL,data TEXT NOT NULL,updated INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS room_events(seq INTEGER PRIMARY KEY,code TEXT NOT NULL,uid INTEGER,kind TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS room_activity ON rooms(phase,updated);
CREATE INDEX IF NOT EXISTS room_timeline ON room_events(code,seq);
CREATE TABLE IF NOT EXISTS room_commands(
  id INTEGER PRIMARY KEY, code TEXT NOT NULL, op TEXT NOT NULL CHECK(op IN ('close','terminate')),
  reason TEXT NOT NULL, actor INTEGER NOT NULL, request TEXT NOT NULL UNIQUE, version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','done','rejected')), detail TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS deck_matches(
  deck_id INTEGER NOT NULL, version INTEGER NOT NULL, match_id TEXT NOT NULL, uid INTEGER NOT NULL,
  PRIMARY KEY(deck_id, match_id)
) STRICT;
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
    turnSeconds: r.turnSeconds,
    deadline: r.phase === 'playing' && r.clock && !r.clock.paused ? deadline(r) : undefined,
    private: r.private,
    mine: r.seats.some((s) => s.uid === uid),
    seats: r.seats.map((s) => ({
      name: s.name,
      online: sockets.get(code)?.has(s.uid) ?? false,
      ready: !!s.cards,
      rematch: !!s.rematch,
      offlineSince: s.offlineSince,
    })),
  }
}
function allowed(r: Table, user: Player) {
  const member = r.seats.some((s) => s.uid === user.uid)
  if (r.phase === 'closed' || (!member && (r.mode === 'cpu' || r.seats.length >= 2 || r.phase !== 'waiting')))
    throw Error('房间已关闭或没有空位')
}
function create(
  user: Pick<Player, 'uid' | 'username'>,
  name: string,
  mode: RoomMode,
  hidden: boolean,
  game?: Game,
  opponent?: Player,
  turnSeconds = defaultTurnSeconds,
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
    turnSeconds: mode === 'duel' ? turnSeconds : undefined,
  }
  if (opponent) r.seats.push({ uid: opponent.uid, name: opponent.username, offlineSince: Date.now() })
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
  for (const s of r.seats) delete s.rematch
  const [a, b] = r.seats
  const game = startMatch([a.cards!, b?.cards ?? a.cards!])
  r.game = game
  r.phase = 'playing'
  if (r.turnSeconds) r.clock = { started: Date.now(), spent: 0 }
  beginMatch(game, a.uid, b?.uid ?? null, r.code)
  if (r.mode === 'cpu' && game.actor === 1)
    run(r, 1, { id: game.id!, version: game.version, index: bot(game) }, randomUUID())
  for (const seat of r.seats)
    if (seat.deckId)
      db.prepare('INSERT OR IGNORE INTO deck_matches(deck_id,version,match_id,uid) VALUES(?,?,?,?)').run(
        seat.deckId,
        seat.deckVersion ?? 0,
        game.id!,
        seat.uid,
      )
}
function run(r: Table, seat: number, command: Command, id: string) {
  if (!r.game || command.id !== r.game.id) throw Error('对局已改变')
  const seen = recorded(command.id, seat, id)
  if (seen) {
    if (seen.payload !== JSON.stringify(command)) throw Error('请求编号重复')
    return
  }
  const previousTurn = r.game.turn
  const result = advance(r.game, seat, command, r.mode === 'cpu')
  r.game = result.game
  if (r.clock) {
    const now = Date.now()
    r.clock = { started: now, spent: previousTurn === r.game.turn ? r.clock.spent + now - r.clock.started : 0 }
  }
  if (r.game.result) r.phase = 'finished'
  record(r.game, result.steps, id)
  return result.frames
}
function deadline(r: Table) {
  const clock = r.clock!
  return clock.started + Math.min(decisionMs, r.turnSeconds! * 1000 - clock.spent)
}
function expireClock(r: Table) {
  if (r.phase !== 'playing' || !r.game || !r.clock || r.clock.paused || Date.now() < deadline(r)) return false
  const game = r.game
  run(r, game.actor, {
    id: game.id!,
    version: game.version,
    expiry: r.turnSeconds! * 1000 - r.clock.spent <= decisionMs ? 'turn' : 'decision',
  }, randomUUID())
  save(r, null, 'decision-timeout')
  return true
}
function handle(r: Table, user: Player, m: RoomMessage) {
  const seat = r.seats.findIndex((s) => s.uid === user.uid)
  if (seat < 0 || r.phase === 'closed') throw Error('房间不可用')
  const member = r.seats[seat]
  let frames: Frames | undefined
  if (m.op === 'act') {
    if (expireClock(r)) {
      return
    }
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
      loopCount: a.loopCount,
      selection: a.selection,
      payment: a.payment,
      concede: a.concede === true,
    }
    frames = run(r, seat, command, m.requestId)
    if (!frames) return
  } else if (m.op === 'rematch' || m.op === 'decline') {
    if (r.phase !== 'finished' || !r.game?.result || r.game.result.winner < 0 || m.matchId !== r.game.id)
      throw Error('对局已改变')
    if (m.op === 'decline') {
      for (const s of r.seats) delete s.rematch
    } else {
      for (const s of r.seats) {
        const connection = sockets.get(r.code)?.get(s.uid)
        if (!s.cards || !connection || current(connection.session)?.uid !== s.uid) throw Error('等待对手连接')
      }
      member.rematch = true
      if (r.seats.every((s) => s.rematch)) start(r)
    }
  } else if (m.op === 'leave') {
    if (r.phase === 'playing') {
      if (m.matchId && m.matchId !== r.game!.id) throw Error('对局已改变')
      frames = run(r, seat, { id: r.game!.id!, version: r.game!.version, expiry: 'leave' }, m.requestId)
    }
    if (r.phase === 'waiting' && r.seats.length > 1) r.seats.splice(seat, 1)
    else r.phase = 'closed'
  } else if (r.phase === 'waiting' && m.op === 'cancel') delete member.cards
  else if (r.phase === 'waiting' && m.op === 'ready') {
    if (!Number.isSafeInteger(m.version)) throw Error('请选择已保存的卡组')
    const cards = practiceDeck(user.uid, m.deck!, m.version)
    startMatch([cards, cards]) // check starter and numeric fields before locking the deck
    member.cards = cards
    member.deckId = m.deck
    member.deckVersion = m.version
    if (r.mode === 'cpu' || (r.seats.length === 2 && r.seats.every((s) => s.cards && !s.offlineSince)))
      start(r)
  } else throw Error('当前操作不可用')
  save(r, user.uid, m.op === 'act' && r.phase === 'finished' ? 'finish' : m.op)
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
        if (m.op === 'leave' && !r.game) client.send('left', {})
        publish(r, client, m.requestId, frames)
      } catch (e) {
        const message = e instanceof Error ? e.message : '操作失败'
        noteRoom(code, 'error', message)
        client.send('failure', {
          requestId: m?.requestId,
          message,
        })
      }
    })
  }
  onAuth(_client: Client, { session, code }: Ticket) {
    const user = current(session)
    if (!user || code !== this.code) throw Error('请重新登录')
    accountOpen(user.uid)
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
    if (r.clock?.paused && r.seats.every((s) => !s.offlineSince)) {
      r.clock.started += Date.now() - r.clock.paused
      delete r.clock.paused
    }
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
    if (!db.prepare('SELECT 1 FROM rooms WHERE code=?').get(this.code)) return
    const r = read(this.code)
    const seat = r.seats.find((s) => s.uid === uid)
    if (!seat || r.phase === 'closed') return
    if (r.phase === 'finished') {
      for (const s of r.seats) delete s.rematch
      if (!this.peers.size) r.phase = 'closed'
    }
    seat.offlineSince = Date.now()
    if (r.clock) r.clock.paused ??= seat.offlineSince
    if (r.phase === 'waiting') delete seat.cards
    transaction(() => {
      if (bothOffline(r)) {
        if (r.phase === 'playing') {
          run(r, 0, { id: r.game!.id!, version: r.game!.version, expiry: 'abandoned' }, randomUUID())
        }
        r.phase = 'closed'
      }
      save(r, uid, 'disconnect')
    })
    publish(r)
  }
  onDispose() {
    if (sockets.get(this.code) === this.peers) sockets.delete(this.code)
  }
}
function bothOffline(r: Table) {
  return r.mode === 'duel' && r.seats.length === 2 && r.seats.every((s) => s.offlineSince)
}
function active() {
  return db
    .prepare("SELECT data FROM rooms WHERE phase IN ('waiting','playing') ORDER BY updated DESC")
    .all()
    .map((row) => JSON.parse(String(row.data)) as Table)
}
function sweep() {
  drainRoomCommands()
  for (const peers of sockets.values())
    for (const { client, session } of peers.values()) {
      if (!current(session)) client.leave(4003)
    }
  for (const r of active()) {
    if (transaction(() => expireClock(r))) {
      publish(r)
      continue
    }
    if (r.mode === 'cpu' && r.phase === 'waiting') continue
    // Keep a disconnected player's seat while their opponent is still here.
    // A restart or an unclaimed reservation has no socket leave event.
    if (r.mode === 'duel' && r.seats.length === 2 && !bothOffline(r)) continue
    const seat = r.seats.findIndex((s) => s.offlineSince && Date.now() - s.offlineSince >= grace)
    if (seat < 0) continue
    transaction(() => {
      if (r.phase === 'playing') {
        const all = r.mode === 'duel' && r.seats.every((s) => s.offlineSince)
        if (all && r.seats.some((s) => Date.now() - s.offlineSince! < grace)) return
        run(
          r,
          seat,
          {
            id: r.game!.id!,
            version: r.game!.version,
            expiry: all ? 'abandoned' : 'offline',
          },
          randomUUID(),
        )
      }
      r.phase = 'closed'
      save(r, null, 'timeout')
    })
    publish(r)
  }
}
// Legacy snapshots have no trustworthy earlier event stream. Keep the old row as a backup.
function migratePractice() {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='practice'").get()) return
  db.exec('CREATE TABLE IF NOT EXISTS imported_practice(uid INTEGER PRIMARY KEY,code TEXT UNIQUE) STRICT')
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
        db.prepare('INSERT OR IGNORE INTO archives(id,final) VALUES(?,?)').run(game.id, JSON.stringify(game))
      db.prepare('INSERT INTO imported_practice VALUES(?,?)').run(uid, code)
    })
  }
}
export async function attachRooms(server: Server) {
  migratePractice()
  await matchMaker.setup()
  new WebSocketTransport({
    server,
    maxPayload: 8192,
    pingInterval: 5000,
    pingMaxRetries: 3,
  })
  matchMaker.defineRoomType('battle', TableRoom).filterBy(['code'])
  await matchMaker.accept()
  for (const r of active()) {
    if (r.clock) r.clock.paused ??= Number(db.prepare('SELECT updated FROM rooms WHERE code=?').get(r.code)?.updated)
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
export function listRooms(query: string) {
  const q = query.trim().toLowerCase()
  return db
    .prepare('SELECT code, phase, data, updated FROM rooms ORDER BY updated DESC LIMIT 80')
    .all()
    .map((row) => {
      const r = JSON.parse(String(row.data)) as Table
      return {
        code: r.code,
        name: r.name,
        mode: r.mode,
        phase: r.phase,
        private: r.private,
        version: Number(row.updated),
        seats: r.seats.map((s) => ({
          uid: s.uid,
          name: s.name,
          ready: !!s.cards,
          online: sockets.get(r.code)?.has(s.uid) ?? false,
        })),
      }
    })
    .filter(
      (r) => !q || [r.code, r.name, ...r.seats.map((s) => s.name)].some((v) => v.toLowerCase().includes(q)),
    )
}
export function describeRoom(code: string) {
  const row = db.prepare('SELECT phase, data, updated FROM rooms WHERE code=?').get(code) as
    { phase: string; data: string; updated: number } | undefined
  if (!row) return null
  const r = JSON.parse(row.data) as Table
  const events = db
    .prepare('SELECT seq, uid, kind, at FROM room_events WHERE code=? ORDER BY seq')
    .all(code) as {
    seq: number
    uid: number | null
    kind: string
    at: number
  }[]
  const commands = db
    .prepare('SELECT op, status, detail, reason, actor, at FROM room_commands WHERE code=? ORDER BY id')
    .all(code)
  const started = events[0]?.at ?? Number(row.updated)
  const end = r.phase === 'waiting' || r.phase === 'playing' ? Date.now() : Number(row.updated)
  return {
    code: r.code,
    name: r.name,
    mode: r.mode,
    private: r.private,
    phase: r.phase,
    version: Number(row.updated),
    runtime: Math.max(0, end - started),
    matchId: r.game?.id ?? null,
    seats: r.seats.map((s) => ({
      uid: s.uid,
      name: s.name,
      ready: !!s.cards,
      online: sockets.get(r.code)?.has(s.uid) ?? false,
      offlineSince: s.offlineSince ?? null,
    })),
    events,
    commands,
    logs: roomLogs(code),
  }
}
export function closeAllRooms(actor: number) {
  const rows = db
    .prepare(`SELECT code, phase, updated FROM rooms WHERE phase IN ('waiting','playing')`)
    .all() as { code: string; phase: string; updated: number }[]
  return rows.map((row) =>
    submitRoomCommand({
      code: row.code,
      op: row.phase === 'waiting' ? 'close' : 'terminate',
      reason: '一键关停',
      actor,
      request: randomUUID(),
      version: Number(row.updated),
    }),
  )
}
export function roomsForPlayer(uid: number) {
  return db
    .prepare('SELECT code, phase, data FROM rooms')
    .all()
    .flatMap((row) => {
      const table = JSON.parse(String(row.data)) as Table
      return table.seats.some((seat) => seat.uid === uid)
        ? [{ code: String(row.code), phase: String(row.phase) }]
        : []
    })
}
export function playerBusy(uid: number) {
  return roomsForPlayer(uid).find((room) => room.phase === 'waiting' || room.phase === 'playing') ?? null
}
function leaveRoom(code: string) {
  const peers = sockets.get(code)
  if (!peers) return
  for (const { client } of peers.values()) {
    try {
      client.leave()
    } catch {
      /* 连接可能已经断开 */
    }
  }
  sockets.delete(code)
}
export function dropRooms(codes: string[]) {
  const logs = db.prepare('DELETE FROM room_logs WHERE code=?')
  const commands = db.prepare('DELETE FROM room_commands WHERE code=?')
  const events = db.prepare('DELETE FROM room_events WHERE code=?')
  const rooms = db.prepare('DELETE FROM rooms WHERE code=?')
  for (const code of codes) {
    logs.run(code)
    commands.run(code)
    events.run(code)
    rooms.run(code)
    leaveRoom(code)
  }
}
export function dropAllRooms() {
  db.exec('DELETE FROM room_logs; DELETE FROM room_commands; DELETE FROM room_events; DELETE FROM rooms')
  for (const code of [...sockets.keys()]) leaveRoom(code)
}
export function drainRoomCommands() {
  const pending = db
    .prepare(
      `SELECT id, code, op, reason, actor, request, version FROM room_commands WHERE status='pending' ORDER BY id`,
    )
    .all() as {
    id: number
    code: string
    op: 'close' | 'terminate'
    reason: string
    actor: number
    request: string
    version: number
  }[]
  for (const cmd of pending) {
    let frames: Frames | undefined
    let room: Table | undefined
    try {
      transaction(() => {
        const row = db.prepare('SELECT data, updated FROM rooms WHERE code=?').get(cmd.code) as
          { data: string; updated: number } | undefined
        if (!row) throw Error('房间不存在')
        if (Number(row.updated) !== Number(cmd.version)) throw Error('房间已变更')
        const r = JSON.parse(row.data) as Table
        if (cmd.op === 'close') {
          if (r.phase !== 'waiting') throw Error('只能关闭等待中的房间')
          r.phase = 'closed'
          save(r, cmd.actor, 'admin-close')
        } else {
          if (r.phase !== 'playing' || !r.game?.id) throw Error('没有进行中的对局')
          frames = run(
            r,
            0,
            {
              id: r.game.id,
              version: r.game.version,
              expiry: 'admin',
              note: cmd.reason.slice(0, 80),
            },
            cmd.request,
          )
          save(r, cmd.actor, 'admin-terminate')
        }
        db.prepare(`UPDATE room_commands SET status='done', detail=? WHERE id=?`).run(
          cmd.op === 'close' ? '已关闭' : '已终止并归档',
          cmd.id,
        )
        room = r
      })
      if (room) publish(room, undefined, undefined, frames)
    } catch (e) {
      db.prepare(`UPDATE room_commands SET status='rejected', detail=? WHERE id=? AND status='pending'`).run(
        e instanceof Error ? e.message : '操作失败',
        cmd.id,
      )
    }
  }
}
export function submitRoomCommand(input: {
  code: string
  op: 'close' | 'terminate'
  reason: string
  actor: number
  request: string
  version: number
}) {
  const existing = db
    .prepare('SELECT status, detail, code FROM room_commands WHERE request=?')
    .get(input.request) as { status: string; detail: string; code: string } | undefined
  if (existing) {
    if (existing.code !== input.code) throw Error('请求编号重复')
    const row = db.prepare('SELECT phase, updated FROM rooms WHERE code=?').get(input.code) as
      { phase: string; updated: number } | undefined
    return {
      status: existing.status,
      detail: existing.detail,
      phase: row?.phase ?? '',
      version: Number(row?.updated ?? 0),
    }
  }
  db.prepare(
    `INSERT INTO room_commands(code,op,reason,actor,request,version,status,detail,at)
     VALUES(?,?,?,?,?,?,'pending','',?)`,
  ).run(input.code, input.op, input.reason, input.actor, input.request, input.version, Date.now())
  drainRoomCommands()
  const done = db.prepare('SELECT status, detail FROM room_commands WHERE request=?').get(input.request) as {
    status: string
    detail: string
  }
  const row = db.prepare('SELECT phase, updated FROM rooms WHERE code=?').get(input.code) as
    { phase: string; updated: number } | undefined
  return {
    status: done.status,
    detail: done.detail,
    phase: row?.phase ?? '',
    version: Number(row?.updated ?? 0),
  }
}

type WaitingPlayer = {
  user: Player
  session: string
  finish: (room: TableInfo | null, replaced?: boolean) => void
}
let waiting: WaitingPlayer | undefined
export async function rooms(
  req: IncomingMessage,
  url: URL,
  session: string,
  json: (status: number, data: unknown) => void,
  signal: AbortSignal,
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
            t.mode !== 'cpu' &&
            (t.mine || !t.private) &&
            [t.code, t.name, ...t.seats.map((s) => s.name)].some((v) => v.toLowerCase().includes(query)),
        ),
    )
  }
  if (req.method === 'GET' && pathname === '/api/matches') {
    const rows = db
      .prepare(
        'SELECT m.id,m.a,m.b,m.room,a.ended,a.final FROM matches m JOIN archives a ON m.id=a.id WHERE m.a=? OR m.b=? ORDER BY ended DESC LIMIT 50',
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
          canReport: row.b !== null,
          result: snapshot(g, row.a === user.uid ? 0 : 1).result,
        }
      }),
    )
  }
  if (req.method === 'GET' && pathname.startsWith('/api/matches/')) {
    const id = pathname.split('/').at(-1)!
    const row = db
      .prepare('SELECT m.a FROM matches m JOIN archives x ON x.id=m.id WHERE m.id=? AND (m.a=? OR m.b=?)')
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
    if (pathname === '/api/rooms/presence') return json(200, heartbeat(session, body?.count === true))
    if (pathname === '/api/rooms/match') {
      accountOpen(user.uid)
      if (signal.aborted) return
      if (waiting && (waiting.user.uid === user.uid || current(waiting.session)?.uid !== waiting.user.uid))
        waiting.finish(null, true)
      if (waiting) {
        const peer = waiting
        const table = create(peer.user, '匹配对战', 'duel', true, undefined, user)
        peer.finish(table)
        return json(200, table)
      }
      const timer = setTimeout(() => finish(null), 25000)
      const cancel = () => finish(null)
      function finish(room: TableInfo | null, replaced = false) {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        if (waiting?.finish === finish) waiting = undefined
        if (!signal.aborted) json(replaced ? 409 : 200, replaced ? { error: '匹配已取消' } : room)
      }
      waiting = { user, session, finish }
      signal.addEventListener('abort', cancel)
      return
    }
    if (pathname === '/api/rooms') {
      accountOpen(user.uid)
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      if (!name || name.length > 32 || !['cpu', 'duel'].includes(body.mode))
        throw Error('请输入房间名称并选择模式')
      const turnSeconds = body.turnSeconds ?? defaultTurnSeconds
      if (!Number.isInteger(turnSeconds) || turnSeconds < 1 || turnSeconds > 86400)
        throw Error('每回合时间须为 1 至 86400 秒')
      return json(200, create(user, name, body.mode, body.private === true, undefined, undefined, turnSeconds))
    }
    if (pathname === '/api/rooms/join') {
      accountOpen(user.uid)
      const code = String(body?.code ?? '').toUpperCase()
      allowed(read(code), user)
      return json(200, await matchMaker.joinOrCreate('battle', { code, session }))
    }
    return json(404, { error: '接口不存在' })
  } catch (e) {
    return json(400, { error: e instanceof Error ? e.message : '加入失败' })
  }
}
