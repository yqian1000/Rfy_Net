import type { IncomingMessage } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { db, demo, expireBans, hash, lifetime, revokeSessions, token } from './store.ts'
import { readBody, inspectSaved } from './decks.ts'
import { history, transaction } from './archive.ts'
import { advance, replay } from './match.ts'
import { siteStatus } from './community.ts'
import {
  closeAllRooms,
  describeRoom,
  dropAllRooms,
  dropRooms,
  listRooms,
  playerBusy,
  roomsForPlayer,
  submitRoomCommand,
} from './rooms.ts'
import { runtimeLogs } from './runtime-log.ts'
import type { Game } from './game.ts'
import { isDeepStrictEqual } from 'node:util'

export const adminEnabled = () => process.env.RFY_ADMIN !== 'off'
const roles = ['super', 'sub'] as const
type Role = (typeof roles)[number]
const writers = {
  freeze: ['super', 'sub'],
  unfreeze: ['super', 'sub'],
  revoke: ['super', 'sub'],
  profile: ['super', 'sub'],
  close: ['super', 'sub'],
  terminate: ['super', 'sub'],
  review: ['super', 'sub'],
  retry: ['super', 'sub'],
  note: ['super', 'sub'],
  recheck: ['super', 'sub'],
  disable: ['super', 'sub'],
  restore: ['super', 'sub'],
  clear: ['super'],
  delete: ['super'],
} as const
type WriteOp = keyof typeof writers
const adminConfigPath = () =>
  process.env.RFY_ADMIN_CONFIG?.trim() || fileURLToPath(new URL('../admin.json', import.meta.url))
export function adminConfigUsed() {
  return existsSync(adminConfigPath())
}

db.exec(`
CREATE TABLE IF NOT EXISTS staff(
  uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('support','ops','judge','admin'))
) STRICT;
CREATE TABLE IF NOT EXISTS admin_audit(
  id INTEGER PRIMARY KEY, actor INTEGER NOT NULL, role TEXT NOT NULL, object TEXT NOT NULL,
  reason TEXT NOT NULL, summary TEXT NOT NULL, at INTEGER NOT NULL DEFAULT (unixepoch()),
  result TEXT NOT NULL CHECK(result IN ('ok','denied')), request TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS admin_requests(
  request TEXT PRIMARY KEY, actor INTEGER NOT NULL, payload TEXT NOT NULL,
  status INTEGER NOT NULL, body TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS match_admin(id TEXT PRIMARY KEY, rev INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE IF NOT EXISTS match_notes(
  id INTEGER PRIMARY KEY, match_id TEXT NOT NULL, actor INTEGER NOT NULL,
  body TEXT NOT NULL, at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE IF NOT EXISTS archive_log(
  id INTEGER PRIMARY KEY, match_id TEXT NOT NULL, kind TEXT NOT NULL,
  summary TEXT NOT NULL, at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE IF NOT EXISTS admin_accounts(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
  salt BLOB NOT NULL, scrypt_v1 BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS admin_sessions(
  digest TEXT PRIMARY KEY, account INTEGER NOT NULL REFERENCES admin_accounts(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
) STRICT;
`)
const scryptOpts = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
const derive = (password: string, salt: Uint8Array) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, scryptOpts, (err, key) => (err ? reject(err) : resolve(key))),
  )
{
  const columns = db.prepare('PRAGMA table_info(admin_accounts)').all() as { name: string }[]
  if (!columns.some((column) => column.name === 'disabled'))
    db.exec('ALTER TABLE admin_accounts ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0')
}
let seeded: Promise<void> | undefined
function readAdminName(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 32 || /[\x00-\x1f\x7f:]/.test(name)) throw Error('后台账号无效')
  return name
}
function readAdminPassword(value: unknown) {
  const password = typeof value === 'string' ? value : ''
  if (password.length < 8 || password.length > 128) throw Error('后台密码需为 8 至 128 个字符')
  return password
}
function loadSuperAccount() {
  const path = adminConfigPath()
  if (existsSync(path)) {
    const raw = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as {
      name?: unknown
      password?: unknown
    }
    return { name: readAdminName(raw.name), password: readAdminPassword(raw.password) }
  }
  const spec = process.env.RFY_ADMINS?.trim()
  if (spec) {
    const [name, password] = spec.split(',')[0]?.trim().split(':') ?? []
    if (name && password) return { name: readAdminName(name), password: readAdminPassword(password) }
  }
  if (demo) return { name: 'admin', password: 'rfy-admin' }
  return null
}
async function saveAccount(name: string, password: string, role: Role) {
  const salt = randomBytes(16)
  const digest = await derive(password, salt)
  db.prepare(
    `INSERT INTO admin_accounts(name,role,salt,scrypt_v1,disabled) VALUES(?,?,?,?,0)
     ON CONFLICT(name) DO UPDATE SET role=excluded.role, salt=excluded.salt, scrypt_v1=excluded.scrypt_v1, disabled=0`,
  ).run(name, role, salt, digest)
}
function seedAdmins() {
  seeded ??= (async () => {
    db.exec(`UPDATE admin_accounts SET role='super' WHERE role='admin'`)
    db.exec(`UPDATE admin_accounts SET role='sub' WHERE role IN ('support','ops','judge')`)
    const spec = process.env.RFY_ADMINS?.trim()
    if (spec && !adminConfigUsed()) {
      for (const part of spec.split(',').map((item) => item.trim()).filter(Boolean).slice(1)) {
        const [name, password] = part.split(':')
        if (!name || !password) continue
        await saveAccount(readAdminName(name), readAdminPassword(password), 'sub')
      }
    }
    const owner = loadSuperAccount()
    if (!owner) return
    await saveAccount(owner.name, owner.password, 'super')
    db.prepare(`UPDATE admin_accounts SET role='sub' WHERE role='super' AND name<>?`).run(owner.name)
  })()
  return seeded
}
export function adminCurrent(session: string) {
  if (!session) return undefined
  return db
    .prepare(
      `SELECT a.id, a.name, a.role FROM admin_sessions s
       JOIN admin_accounts a ON a.id=s.account
       WHERE s.digest=? AND s.expires>unixepoch() AND a.disabled=0`,
    )
    .get(hash(session)) as { id: number; name: string; role: Role } | undefined
}
async function checkAdmin(name: string, password: string) {
  await seedAdmins()
  const row = db
    .prepare('SELECT id, role, salt, scrypt_v1, disabled FROM admin_accounts WHERE name=?')
    .get(name) as
    | { id: number; role: Role; salt: Uint8Array; scrypt_v1: Uint8Array; disabled: number }
    | undefined
  if (!row || row.disabled || typeof password !== 'string') return undefined
  const digest = await derive(password, row.salt)
  if (row.scrypt_v1.length !== digest.length || !timingSafeEqual(row.scrypt_v1, digest)) return undefined
  return row
}
function maskAccount(provider: string, subject: string) {
  if (provider === 'email') {
    const at = subject.indexOf('@')
    if (at > 0) return subject[0] + '***' + subject.slice(at)
  }
  if (subject.length <= 2) return '***'
  return subject.slice(0, 1) + '***' + subject.slice(-1)
}
function audit(
  actor: number,
  role: string,
  object: string,
  reason: string,
  summary: string,
  result: 'ok' | 'denied',
  request: string | null,
) {
  db.prepare(
    `INSERT INTO admin_audit(actor,role,object,reason,summary,result,request) VALUES(?,?,?,?,?,?,?)`,
  ).run(actor, role, object, reason, summary, result, request)
}
function matchRev(id: string) {
  db.prepare('INSERT OR IGNORE INTO match_admin(id) VALUES(?)').run(id)
  return (db.prepare('SELECT rev FROM match_admin WHERE id=?').get(id) as { rev: number }).rev
}
function bumpMatch(id: string, version: number) {
  const changed = db
    .prepare('UPDATE match_admin SET rev=rev+1 WHERE id=? AND rev=?')
    .run(id, version)
  if (!changed.changes) throw Error('对局资料已变更')
  return version + 1
}
function publicGame(game: Game) {
  return {
    phase: game.phase,
    turn: game.turn,
    version: game.version,
    result: game.result,
    events: game.events,
    counts: (game.players ?? []).map((p) => ({
      seat: p.seat,
      deck: p.deck?.length ?? 0,
      hand: Array.isArray(p.hand) ? p.hand.length : 0,
    })),
  }
}
function privateView(game: Game) {
  return {
    seed: game.seed,
    phase: game.phase,
    turn: game.turn,
    version: game.version,
    actor: game.actor,
    result: game.result,
    pending: game.pending ?? null,
    events: game.events,
    players: game.players,
  }
}
function loadMatch(id: string) {
  return db
    .prepare(
      `SELECT m.id, m.room, m.a, m.b, m.initial, m.engine, m.versions, m.created, a.final, a.ended
       FROM matches m LEFT JOIN archives a ON a.id=m.id WHERE m.id=?`,
    )
    .get(id) as
    | {
        id: string
        room: string | null
        a: number
        b: number | null
        initial: string
        engine: string
        versions: string
        created: number
        final: string | null
        ended: number | null
      }
    | undefined
}
function names(a: number, b: number | null) {
  const read = (uid: number | null) =>
    uid == null
      ? null
      : ((db.prepare('SELECT username FROM users WHERE uid=?').get(uid) as { username: string } | undefined)
          ?.username ?? String(uid))
  return [
    { uid: a, name: read(a) },
    { uid: b, name: read(b) },
  ]
}
function matchSummary(id: string) {
  const row = loadMatch(id)
  if (!row) return null
  const game = JSON.parse(row.final ?? row.initial) as Game
  const notes = db
    .prepare('SELECT id, actor, body, at FROM match_notes WHERE match_id=? ORDER BY id')
    .all(id)
  const log = db
    .prepare('SELECT kind, summary, at FROM archive_log WHERE match_id=? ORDER BY id')
    .all(id)
  return {
    id: row.id,
    room: row.room,
    players: names(row.a, row.b),
    engine: row.engine,
    versions: JSON.parse(row.versions),
    created: row.created,
    ended: row.ended,
    archive: row.final ? 'complete' : 'missing',
    ...publicGame(game),
    version: matchRev(id),
    notes,
    log,
  }
}
function readWrite(body: Record<string, unknown> | null, confirm: string) {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
  const requestId = typeof body?.requestId === 'string' ? body.requestId : ''
  if (reason.length > 200 || /[\x00-\x1f\x7f]/.test(reason)) throw Error('操作说明过长')
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(requestId)) throw Error('请求格式错误')
  if (!Number.isSafeInteger(body?.version)) throw Error('请确认对象版本')
  if (String(body?.confirm ?? '') !== confirm) throw Error('确认对象不一致')
  return { reason, requestId, version: body!.version as number }
}

export async function admin(
  req: IncomingMessage,
  url: URL,
  session: string,
  json: (status: number, data: unknown) => void,
  setCookie: (key: string, value: string, age: number) => void,
) {
  if (!adminEnabled()) return json(404, { error: 'not_found' })
  await seedAdmins()
  const { pathname, searchParams } = url
  if (req.method === 'POST' && pathname === '/api/admin/login') {
    const body = (await readBody(req)) as { name?: unknown; password?: unknown } | null
    const account = await checkAdmin(String(body?.name ?? ''), String(body?.password ?? ''))
    if (!account) return json(401, { error: '账号或密码不正确' })
    const next = token()
    db.prepare('INSERT INTO admin_sessions(digest,account,expires) VALUES(?,?,unixepoch()+?)').run(
      hash(next),
      account.id,
      lifetime,
    )
    setCookie('admin', next, lifetime)
    return json(200, { ok: true })
  }
  if (req.method === 'DELETE' && pathname === '/api/admin/session') {
    if (session) db.prepare('DELETE FROM admin_sessions WHERE digest=?').run(hash(session))
    setCookie('admin', '', 0)
    return json(204, null)
  }
  const actor = adminCurrent(session)
  if (!actor) return json(401, { error: '请重新登录' })
  const uid = actor.id
  const role = actor.role
  if (pathname === '/api/admin/site') {
    if (req.method === 'GET') return json(200, siteStatus())
    if (req.method !== 'POST' || role !== 'super') return json(403, { error: '需要最高权限' })
    const body = await readBody(req)
    const announcement = typeof body?.announcement === 'string' ? body.announcement.trim() : null
    const version = typeof body?.version === 'string' ? body.version.trim() : ''
    if (announcement === null || announcement.length > 2000 || !version || version.length > 40)
      return json(400, { error: '请检查版本号与公告长度' })
    return transaction(() => {
      db.prepare('UPDATE site_settings SET announcement=?,version=? WHERE id=1').run(announcement, version)
      audit(uid, role, 'site', '', '更新公告和版本号', 'ok', null)
      return json(200, siteStatus())
    })
  }
  if (pathname === '/api/admin/support' && req.method === 'GET')
    return json(200, db.prepare('SELECT * FROM support_requests ORDER BY status DESC,id DESC LIMIT 100').all())
  const supportId = Number(pathname.match(/^\/api\/admin\/support\/(\d+)$/)?.[1])
  if (supportId && req.method === 'POST') {
    const body = await readBody(req)
    const reply = typeof body?.reply === 'string' ? body.reply.trim() : ''
    if (!reply || reply.length > 2000 || !['open', 'closed'].includes(body?.status))
      return json(400, { error: '请填写处理记录并选择状态' })
    return transaction(() => {
      const changed = db.prepare('UPDATE support_requests SET reply=?,status=? WHERE id=? AND status=? AND reply=?')
        .run(reply, body.status, supportId, String(body.previousStatus), String(body.previousReply))
      if (!changed.changes) return json(409, { error: '工单已变更，请刷新后重试' })
      audit(uid, role, 'support:' + supportId, '', '更新处理记录', 'ok', null)
      return json(200, { ok: true })
    })
  }
  if (req.method === 'GET' && pathname === '/api/admin/logs')
    return json(200, {
      runtime: runtimeLogs(),
      errors: runtimeLogs().filter((line) => line.level === 'error'),
    })
  if (req.method === 'GET' && pathname === '/api/admin/session') {
    return json(200, { role, username: actor.name, uid })
  }
  if (req.method === 'GET' && pathname === '/api/admin/players') {
    expireBans()
    const q = searchParams.get('q')?.trim().toLowerCase() || ''
    const rows = db
      .prepare(
        `SELECT uid, username, provider, subject, status, last_login AS lastLogin, rev AS version,
                banned_until AS bannedUntil
         FROM users ORDER BY uid DESC LIMIT 80`,
      )
      .all() as {
      uid: number
      username: string
      provider: string
      subject: string
      status: string
      lastLogin: number
      version: number
      bannedUntil: number
    }[]
    return json(
      200,
      rows
        .filter((r) => !q || String(r.uid) === q || r.username.toLowerCase().includes(q))
        .map(({ subject, provider, ...r }) => {
          const busy = playerBusy(r.uid)
          return {
            ...r,
            account: maskAccount(provider, subject),
            provider,
            playing: busy?.phase === 'playing',
            room: busy?.code ?? null,
            roomPhase: busy?.phase ?? null,
          }
        }),
    )
  }
  const playerId = Number(pathname.match(/^\/api\/admin\/players\/(\d+)$/)?.[1])
  if (req.method === 'GET' && playerId) {
    expireBans()
    const row = db
      .prepare(
        `SELECT uid, username, provider, subject, status, last_login AS lastLogin, rev AS version,
                banned_until AS bannedUntil, score, wins, total_matches AS totalMatches, deck_count AS deckCount
         FROM users WHERE uid=?`,
      )
      .get(playerId) as
      | {
          uid: number
          username: string
          provider: string
          subject: string
          status: string
          lastLogin: number
          version: number
          bannedUntil: number
          score: number
          wins: number
          totalMatches: number
          deckCount: number
        }
      | undefined
    if (!row) return json(404, { error: '找不到玩家' })
    const decks = db
      .prepare('SELECT id, name, title, version, disabled FROM decks WHERE uid=? ORDER BY id')
      .all(playerId)
    const matches = db
      .prepare('SELECT id, room, created FROM matches WHERE a=? OR b=? ORDER BY created DESC LIMIT 20')
      .all(playerId, playerId)
    const { subject, provider, ...rest } = row
    const busy = playerBusy(playerId)
    return json(200, {
      ...rest,
      provider,
      account: maskAccount(provider, subject),
      playing: busy?.phase === 'playing',
      room: busy?.code ?? null,
      roomPhase: busy?.phase ?? null,
      decks,
      matches,
    })
  }
  const playerLogs = Number(pathname.match(/^\/api\/admin\/players\/(\d+)\/logs$/)?.[1])
  if (req.method === 'GET' && playerLogs) {
    const pack = exportPlayerLogs(playerLogs)
    if (!pack) return json(404, { error: '找不到玩家' })
    audit(uid, role, 'player:' + playerLogs, '', '导出玩家日志', 'ok', null)
    return json(200, pack)
  }
  if (req.method === 'GET' && pathname === '/api/admin/rooms')
    return json(200, listRooms(searchParams.get('q') ?? ''))
  const roomCode = pathname.match(/^\/api\/admin\/rooms\/([A-Za-z0-9]+)$/)?.[1]?.toUpperCase()
  if (req.method === 'GET' && roomCode) {
    const room = describeRoom(roomCode)
    return room ? json(200, room) : json(404, { error: '找不到房间' })
  }
  if (req.method === 'GET' && pathname === '/api/admin/matches') {
    const q = searchParams.get('q')?.trim() || ''
    const rows = db
      .prepare(
        `SELECT m.id, m.room, m.a, m.b, m.created, a.ended FROM matches m
         LEFT JOIN archives a ON a.id=m.id ORDER BY m.created DESC LIMIT 80`,
      )
      .all() as { id: string; room: string | null; a: number; b: number | null; created: number; ended: number | null }[]
    return json(
      200,
      rows
        .filter((r) => !q || r.id.includes(q) || (r.room ?? '').includes(q.toUpperCase()))
        .map((r) => ({
          id: r.id,
          room: r.room,
          players: names(r.a, r.b),
          created: r.created,
          archive: r.ended ? 'complete' : 'missing',
          version: matchRev(r.id),
        })),
    )
  }
  const matchId = pathname.match(/^\/api\/admin\/matches\/([^/]+)(?:\/(export))?$/)
  if (req.method === 'GET' && matchId && !matchId[2]) {
    const summary = matchSummary(decodeURIComponent(matchId[1]))
    return summary ? json(200, summary) : json(404, { error: '找不到对局' })
  }
  if (req.method === 'GET' && matchId?.[2] === 'export') {
    const summary = matchSummary(decodeURIComponent(matchId[1]))
    if (!summary) return json(404, { error: '找不到对局' })
    audit(uid, role, 'match:' + summary.id, '', '脱敏导出', 'ok', null)
    return json(200, summary)
  }
  if (req.method === 'GET' && pathname === '/api/admin/decks') {
    const q = searchParams.get('q')?.trim().toLowerCase() || ''
    const rows = db
      .prepare(
        `SELECT d.id, d.uid, d.title, d.name, d.version, d.disabled, u.username AS owner
         FROM decks d JOIN users u ON u.uid=d.uid ORDER BY d.updated DESC LIMIT 80`,
      )
      .all() as {
      id: number
      uid: number
      title: string
      name: string
      version: number
      disabled: number
      owner: string
    }[]
    return json(
      200,
      rows
        .filter(
          (r) =>
            !q ||
            String(r.id) === q ||
            r.name.toLowerCase().includes(q) ||
            r.owner.toLowerCase().includes(q) ||
            r.title.toLowerCase().includes(q),
        )
        .map((r) => ({ ...r, disabled: !!r.disabled })),
    )
  }
  const deckId = Number(pathname.match(/^\/api\/admin\/decks\/(\d+)$/)?.[1])
  if (req.method === 'GET' && deckId) {
    const deck = inspectSaved(deckId)
    return deck ? json(200, deck) : json(404, { error: '找不到卡组' })
  }
  if (req.method === 'GET' && pathname === '/api/admin/staff') {
    if (role !== 'super') {
      audit(uid, role, 'staff', '', '拒绝查看管理者', 'denied', null)
      return json(403, { error: '角色无权执行该操作' })
    }
    return json(
      200,
      db
        .prepare(
          `SELECT id, name, role, disabled FROM admin_accounts ORDER BY role='super' DESC, id`,
        )
        .all()
        .map((row) => {
          const item = row as { id: number; name: string; role: string; disabled: number }
          return { ...item, disabled: !!item.disabled }
        }),
    )
  }
  if (req.method === 'GET' && pathname === '/api/admin/audit') {
    if (role !== 'super') {
      audit(uid, role, 'audit', '', '拒绝查看审计', 'denied', null)
      return json(403, { error: '角色无权执行该操作' })
    }
    const object = searchParams.get('object') || ''
    const rows = object
      ? db
          .prepare(
            `SELECT id, actor, role, object, reason, summary, at, result, request
             FROM admin_audit WHERE object=? ORDER BY id DESC LIMIT 50`,
          )
          .all(object)
      : db
          .prepare(
            `SELECT id, actor, role, object, reason, summary, at, result, request
             FROM admin_audit ORDER BY id DESC LIMIT 50`,
          )
          .all()
    return json(200, rows)
  }
  if (req.method !== 'POST') return json(405, { error: 'method' })
  const body = (await readBody(req)) as Record<string, unknown> | null
  if (pathname === '/api/admin/staff' || pathname.startsWith('/api/admin/staff/')) {
    if (role !== 'super') {
      audit(uid, role, 'staff', '', '拒绝：角色无权', 'denied', null)
      return json(403, { error: '角色无权执行该操作' })
    }
    try {
      const result = await applyStaff(pathname, body, uid)
      audit(uid, role, result.object, '', result.summary, 'ok', null)
      return json(200, result.body)
    } catch (e) {
      const message = e instanceof Error ? e.message : '操作失败'
      audit(uid, role, 'staff', '', message, 'denied', null)
      return json(400, { error: message })
    }
  }
  const bulk = pathname.match(/^\/api\/admin\/bulk\/(close-rooms|clear-accounts|clear-rooms|clear-records)$/)
  if (bulk) {
    if (role !== 'super') {
      audit(uid, role, 'bulk:' + bulk[1], '', '拒绝：角色无权', 'denied', null)
      return json(403, { error: '角色无权执行该操作' })
    }
    if (body?.confirm !== bulk[1]) return json(400, { error: '请再次确认' })
    const requestId = typeof body?.requestId === 'string' ? body.requestId : ''
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(requestId)) return json(400, { error: '请求格式错误' })
    try {
      const result = applyBulk(bulk[1], uid)
      audit(uid, role, 'bulk:' + bulk[1], '', result.summary, 'ok', requestId)
      return json(200, result.body)
    } catch (e) {
      const message = e instanceof Error ? e.message : '操作失败'
      audit(uid, role, 'bulk:' + bulk[1], '', message, 'denied', requestId)
      return json(400, { error: message })
    }
  }
  const action = pathname.match(
    /^\/api\/admin\/(players|rooms|matches|decks)\/([^/]+)\/(freeze|unfreeze|revoke|clear|delete|profile|close|terminate|review|retry|notes|recheck|disable|restore)$/,
  )
  if (!action) return json(404, { error: '接口不存在' })
  const [, kind, rawId, rawOp] = action
  const op = (rawOp === 'notes' ? 'note' : rawOp) as WriteOp
  const objectId = kind === 'rooms' ? rawId.toUpperCase() : decodeURIComponent(rawId)
  const object = kind.slice(0, -1) + ':' + objectId
  if (!writers[op].includes(role as never)) {
    audit(uid, role, object, typeof body?.reason === 'string' ? body.reason : '', '拒绝：角色无权', 'denied', typeof body?.requestId === 'string' ? body.requestId : null)
    return json(403, { error: '角色无权执行该操作' })
  }
  let write: { reason: string; requestId: string; version: number }
  try {
    write = readWrite(body, objectId)
  } catch (e) {
    audit(uid, role, object, '', e instanceof Error ? e.message : '请求无效', 'denied', null)
    return json(400, { error: e instanceof Error ? e.message : '请求无效' })
  }
  const payload = JSON.stringify({
    op,
    object,
    reason: write.reason,
    version: write.version,
    confirm: objectId,
    duration: op === 'freeze' ? Number(body?.duration ?? 0) : 0,
  })
  const cached = db
    .prepare('SELECT actor, payload, status, body FROM admin_requests WHERE request=?')
    .get(write.requestId) as { actor: number; payload: string; status: number; body: string } | undefined
  if (cached) {
    if (cached.actor !== uid || cached.payload !== payload) {
      audit(uid, role, object, write.reason, '请求编号重复', 'denied', write.requestId)
      return json(409, { error: '请求编号重复' })
    }
    if (op === 'review') audit(uid, role, object, write.reason, '受控复核', 'ok', write.requestId)
    return json(cached.status, JSON.parse(cached.body))
  }
  try {
    const result = applyWrite(op, objectId, write, uid, body)
    const status = result.status
    transaction(() => {
      db.prepare('INSERT INTO admin_requests(request,actor,payload,status,body) VALUES(?,?,?,?,?)').run(
        write.requestId,
        uid,
        payload,
        status,
        JSON.stringify(result.body),
      )
      audit(
        uid,
        role,
        object,
        write.reason,
        result.summary,
        status < 400 ? 'ok' : 'denied',
        write.requestId,
      )
    })
    return json(status, result.body)
  } catch (e) {
    const message = e instanceof Error ? e.message : '操作失败'
    audit(uid, role, object, write.reason, message, 'denied', write.requestId)
    return json(400, { error: message })
  }
}

function exportPlayerLogs(playerId: number) {
  const row = db
    .prepare(
      `SELECT uid, username, provider, subject, status, last_login AS lastLogin, rev AS version,
              score, wins, total_matches AS totalMatches, deck_count AS deckCount
       FROM users WHERE uid=?`,
    )
    .get(playerId) as
    | {
        uid: number
        username: string
        provider: string
        subject: string
        status: string
        lastLogin: number
        version: number
        score: number
        wins: number
        totalMatches: number
        deckCount: number
      }
    | undefined
  if (!row) return null
  const { subject, provider, ...player } = row
  const busy = playerBusy(playerId)
  return {
    exportedAt: Date.now(),
    player: {
      ...player,
      provider,
      account: maskAccount(provider, subject),
      playing: busy?.phase === 'playing',
      room: busy?.code ?? null,
      roomPhase: busy?.phase ?? null,
    },
    decks: db.prepare('SELECT id, name, title, version, disabled FROM decks WHERE uid=? ORDER BY id').all(playerId),
    matches: db
      .prepare('SELECT id, room, created FROM matches WHERE a=? OR b=? ORDER BY created DESC LIMIT 80')
      .all(playerId, playerId),
    rooms: roomsForPlayer(playerId),
    events: db
      .prepare('SELECT seq, code, kind, at FROM room_events WHERE uid=? ORDER BY seq DESC LIMIT 200')
      .all(playerId),
    audit: db
      .prepare(
        `SELECT id, actor, role, object, reason, summary, at, result, request
         FROM admin_audit WHERE object=? ORDER BY id DESC LIMIT 80`,
      )
      .all('player:' + playerId),
  }
}

function applyWrite(
  op: WriteOp,
  id: string,
  write: { reason: string; requestId: string; version: number },
  actor: number,
  body: Record<string, unknown> | null,
) {
  if (op === 'profile') {
    const target = Number(id)
    const row = db.prepare('SELECT rev FROM users WHERE uid=?').get(target) as { rev: number } | undefined
    if (!row) throw Error('玩家不存在')
    if (row.rev !== write.version) throw Error('玩家资料已变更')
    const source =
      body?.json && typeof body.json === 'object' && body.json
        ? (body.json as Record<string, unknown>)
        : (body ?? {})
    const username = typeof source.username === 'string' ? source.username.trim() : ''
    const status = source.status
    if (!username || username.length > 32 || /[\x00-\x1f\x7f]/.test(username)) throw Error('昵称无效')
    if (status !== 'active' && status !== 'frozen') throw Error('状态无效')
    db.prepare(
      `UPDATE users SET username=?, status=?, banned_until=CASE WHEN ?='active' THEN 0 ELSE banned_until END, rev=rev+1 WHERE uid=? AND rev=?`,
    ).run(username, status, status, target, write.version)
    if(status==='frozen'){
      db.prepare("UPDATE users SET ban_reason=coalesce(nullif(?,''),nullif(ban_reason,''),'管理员封禁') WHERE uid=?").run(write.reason,target)
      revokeSessions(target)
    }
    return { status: 200, summary: '更新账号资料', body: { ok: true, version: write.version + 1 } }
  }
  if (op === 'clear' || op === 'delete') {
    const target = Number(id)
    const row = db.prepare('SELECT rev FROM users WHERE uid=?').get(target) as { rev: number } | undefined
    if (!row) throw Error('玩家不存在')
    if (row.rev !== write.version) throw Error('玩家资料已变更')
    return transaction(() => {
      wipePlayer(target)
      if (op === 'delete') {
        db.prepare('DELETE FROM users WHERE uid=? AND rev=?').run(target, write.version)
        if (db.prepare('SELECT 1 FROM users WHERE uid=?').get(target)) throw Error('用户未能删除')
        return { status: 200, summary: '删除用户', body: { ok: true } }
      }
      db.prepare(
        'UPDATE users SET score=0, wins=0, total_matches=0, deck_count=0, rev=rev+1 WHERE uid=? AND rev=?',
      ).run(target, write.version)
      const left = (
        db.prepare('SELECT COUNT(*) AS n FROM matches WHERE a=? OR b=?').get(target, target) as { n: number }
      ).n
      if (left) throw Error('对局记录未能清理')
      return { status: 200, summary: '清理账号数据', body: { ok: true, version: write.version + 1 } }
    })
  }
  if (op === 'freeze' || op === 'unfreeze' || op === 'revoke') {
    const uid = Number(id)
    expireBans()
    const row = db.prepare('SELECT rev, status FROM users WHERE uid=?').get(uid) as
      | { rev: number; status: string }
      | undefined
    if (!row) throw Error('玩家不存在')
    if (row.rev !== write.version) throw Error('玩家资料已变更')
    if (op === 'freeze') {
      if (row.status === 'frozen') throw Error('账号已封禁')
      const duration = Number(body?.duration ?? 0)
      if (!Number.isSafeInteger(duration) || duration < 0 || duration > 10 * 365 * 24 * 3600)
        throw Error('封禁时长无效')
      const until = duration > 0 ? Math.floor(Date.now() / 1000) + duration : 0
      db.prepare(`UPDATE users SET status='frozen', banned_until=?, ban_reason=?, rev=rev+1 WHERE uid=? AND rev=?`).run(
        until,write.reason || '管理员封禁',
        uid,
        write.version,
      )
      revokeSessions(uid)
      return { status: 200, summary: '封禁账号', body: { ok: true, version: write.version + 1, bannedUntil: until } }
    }
    if (op === 'unfreeze') {
      if (row.status !== 'frozen') throw Error('账号未封禁')
      db.prepare(`UPDATE users SET status='active', banned_until=0, ban_reason='', rev=rev+1 WHERE uid=? AND rev=?`).run(
        uid,
        write.version,
      )
      return { status: 200, summary: '解封账号', body: { ok: true, version: write.version + 1 } }
    }
    revokeSessions(uid)
    db.prepare('UPDATE users SET rev=rev+1 WHERE uid=? AND rev=?').run(uid, write.version)
    return { status: 200, summary: '下线账号', body: { ok: true, version: write.version + 1 } }
  }
  if (op === 'close' || op === 'terminate') {
    const done = submitRoomCommand({
      code: id,
      op,
      reason: write.reason,
      actor,
      request: write.requestId,
      version: write.version,
    })
    if (done.status !== 'done')
      return { status: 409, summary: done.detail || '房间命令被拒绝', body: { error: done.detail || '房间命令被拒绝' } }
    return {
      status: 200,
      summary: op === 'close' ? '关闭等待房' : '终止对局并归档',
      body: { ok: true, phase: done.phase, version: done.version },
    }
  }
  if (op === 'review' || op === 'retry' || op === 'note') {
    const row = loadMatch(id)
    if (!row) throw Error('找不到对局')
    const rev = matchRev(id)
    if (rev !== write.version) throw Error('对局资料已变更')
    if (op === 'review') {
      const { initial, actions } = history(id)
      const timeline = [privateView(initial)]
      let game = initial
      for (const step of actions) {
        game = advance(game, step.seat, step.command, false).game
        timeline.push(privateView(game))
      }
      return {
        status: 200,
        summary: '受控复核',
        body: { id, seed: initial.seed, timeline, steps: actions.map((s) => s.command) },
      }
    }
    if (op === 'note') {
      db.prepare('INSERT INTO match_notes(match_id,actor,body) VALUES(?,?,?)').run(
        id,
        actor,
        write.reason || '后台备注',
      )
      const version = bumpMatch(id, write.version)
      return { status: 200, summary: '添加备注', body: { ok: true, version } }
    }
    const { initial, actions } = history(id)
    let summary = '归档已完成，重试一致'
    try {
      const verified = JSON.parse(JSON.stringify(replay(initial, actions))) as Game
      if (!row.final) {
        db.prepare('INSERT INTO archives(id,final) VALUES(?,?)').run(id, JSON.stringify(verified))
        summary = '已补写归档'
      } else if (!isDeepStrictEqual(verified, JSON.parse(row.final))) {
        summary = '重放与已保存终局不一致，已保留原始结果'
      }
    } catch {
      summary = '归档重试失败，已保留源数据'
    }
    db.prepare('INSERT INTO archive_log(match_id,kind,summary) VALUES(?,?,?)').run(id, 'retry', summary)
    const version = bumpMatch(id, write.version)
    return { status: 200, summary: '重试归档', body: { ok: summary.startsWith('归档重试失败') ? false : true, version, summary } }
  }
  const deck = inspectSaved(Number(id))
  if (!deck) throw Error('找不到卡组')
  if (deck.version !== write.version) throw Error('卡组已变更')
  if (op === 'recheck')
    return { status: 200, summary: '复验卡组', body: { ok: true, version: deck.version, errors: deck.errors } }
  if (op === 'disable') {
    if (deck.disabled) throw Error('卡组已停用')
    const before = db.prepare('SELECT cards, version FROM decks WHERE id=?').get(deck.id) as {
      cards: string
      version: number
    }
    db.prepare('UPDATE decks SET disabled=1 WHERE id=? AND version=? AND disabled=0').run(deck.id, deck.version)
    const after = db.prepare('SELECT cards, version FROM decks WHERE id=?').get(deck.id) as {
      cards: string
      version: number
    }
    if (after.cards !== before.cards || after.version !== before.version) throw Error('卡组快照被改动')
    return { status: 200, summary: '停用卡组', body: { ok: true, version: deck.version } }
  }
  if (!deck.disabled) throw Error('卡组未停用')
  db.prepare('UPDATE decks SET disabled=0 WHERE id=? AND version=? AND disabled=1').run(deck.id, deck.version)
  return { status: 200, summary: '恢复卡组', body: { ok: true, version: deck.version } }
}

function wipePlayer(target: number) {
  const matchIds = (
    db.prepare('SELECT id FROM matches WHERE a=? OR b=?').all(target, target) as { id: string }[]
  ).map((item) => item.id)
  for (const matchId of matchIds) {
    db.prepare('DELETE FROM match_commands WHERE id=?').run(matchId)
    db.prepare('DELETE FROM archives WHERE id=?').run(matchId)
    db.prepare('DELETE FROM match_notes WHERE match_id=?').run(matchId)
    db.prepare('DELETE FROM archive_log WHERE match_id=?').run(matchId)
    db.prepare('DELETE FROM match_admin WHERE id=?').run(matchId)
    db.prepare('DELETE FROM deck_matches WHERE match_id=?').run(matchId)
    db.prepare('DELETE FROM matches WHERE id=?').run(matchId)
  }
  db.prepare('DELETE FROM deck_matches WHERE uid=?').run(target)
  db.prepare('DELETE FROM decks WHERE uid=?').run(target)
  if (db.prepare(`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='imported_practice'`).get())
    db.prepare('DELETE FROM imported_practice WHERE uid=?').run(target)
  dropRooms(roomsForPlayer(target).map((room) => room.code))
  revokeSessions(target)
}

async function applyStaff(pathname: string, body: Record<string, unknown> | null, actor: number) {
  if (pathname === '/api/admin/staff') {
    const name = readAdminName(body?.name)
    const password = readAdminPassword(body?.password)
    if (db.prepare('SELECT 1 FROM admin_accounts WHERE name=?').get(name)) throw Error('后台账号已存在')
    await saveAccount(name, password, 'sub')
    const created = db.prepare('SELECT id, name, role, disabled FROM admin_accounts WHERE name=?').get(name) as {
      id: number
      name: string
      role: string
      disabled: number
    }
    return {
      object: 'staff:' + created.id,
      summary: '创建子级管理者',
      body: { id: created.id, name: created.name, role: created.role, disabled: !!created.disabled },
    }
  }
  const match = pathname.match(/^\/api\/admin\/staff\/(\d+)\/(password|disable|enable|delete)$/)
  if (!match) throw Error('接口不存在')
  const id = Number(match[1])
  const op = match[2]
  const row = db.prepare('SELECT id, name, role FROM admin_accounts WHERE id=?').get(id) as
    | { id: number; name: string; role: string }
    | undefined
  if (!row) throw Error('管理者不存在')
  if (row.role === 'super' || row.id === actor) throw Error('不能改动最高权限管理者')
  if (op === 'password') {
    await saveAccount(row.name, readAdminPassword(body?.password), 'sub')
    db.prepare('DELETE FROM admin_sessions WHERE account=?').run(id)
    return { object: 'staff:' + id, summary: '更新子级管理者密码', body: { ok: true } }
  }
  if (op === 'disable') {
    db.prepare('UPDATE admin_accounts SET disabled=1 WHERE id=?').run(id)
    db.prepare('DELETE FROM admin_sessions WHERE account=?').run(id)
    return { object: 'staff:' + id, summary: '停用子级管理者', body: { ok: true } }
  }
  if (op === 'enable') {
    db.prepare('UPDATE admin_accounts SET disabled=0 WHERE id=?').run(id)
    return { object: 'staff:' + id, summary: '启用子级管理者', body: { ok: true } }
  }
  db.prepare('DELETE FROM admin_accounts WHERE id=?').run(id)
  return { object: 'staff:' + id, summary: '删除子级管理者', body: { ok: true } }
}

function applyBulk(op: string, actor: number) {
  if (op === 'close-rooms') {
    const results = closeAllRooms(actor)
    return { summary: '关停所有房间', body: { ok: true, count: results.length, results } }
  }
  return transaction(() => {
    if (op === 'clear-accounts') {
      const before = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n
      db.exec('DELETE FROM decks; DELETE FROM sessions; DELETE FROM email_credentials; DELETE FROM staff; DELETE FROM users')
      const left = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n
      if (left) throw Error('账号未能清空')
      return { summary: '清空所有账号', body: { ok: true, removed: before } }
    }
    if (op === 'clear-rooms') {
      dropAllRooms()
      const left = (db.prepare('SELECT COUNT(*) AS n FROM rooms').get() as { n: number }).n
      if (left) throw Error('房间未能清空')
      return { summary: '清空所有房间数据', body: { ok: true } }
    }
    db.exec(`DELETE FROM match_commands; DELETE FROM archives; DELETE FROM match_notes;
      DELETE FROM archive_log; DELETE FROM match_admin; DELETE FROM deck_matches; DELETE FROM matches`)
    const left = (db.prepare('SELECT COUNT(*) AS n FROM matches').get() as { n: number }).n
    if (left) throw Error('记录未能清空')
    return { summary: '清空所有记录数据', body: { ok: true } }
  })
}
