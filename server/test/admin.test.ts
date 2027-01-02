import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'

test('admin roles, freeze, room queue, archive retry and redacted export', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rfy-admin-'))
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address() as import('node:net').AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  const config = join(dir, 'admin.json')
  await writeFile(config, JSON.stringify({ name: 'root', password: 'temporary-test' }))
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/main.ts', import.meta.url))], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      RFY_TEST_DB: join(dir, 'test.sqlite'),
      APP_ORIGIN: origin,
      WEB_ORIGIN: origin,
      PORT: String(port),
      RFY_ADMIN_BUILD: '0',
      RFY_ADMIN_CONFIG: config,
    },
  })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const end = once(child, 'exit')
      child.kill()
      await end
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  await Promise.race([
    once(child.stdout!, 'data'),
    once(child, 'exit').then(() => {
      throw Error('startup')
    }),
  ])

  function client() {
    const jar = new Map<string, string>()
    return async (path: string, body?: unknown, status = 200, method = body ? 'POST' : 'GET') => {
      const res = await fetch(origin + path, {
        method,
        headers: {
          origin,
          cookie: [...jar].map(([key, value]) => key + '=' + value).join('; '),
          'content-type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(';')
        const eq = pair.indexOf('=')
        const key = pair.slice(0, eq)
        const value = pair.slice(eq + 1)
        if (!value) jar.delete(key)
        else jar.set(key, value)
      }
      const data = res.status === 204 ? null : await res.json()
      assert.equal(res.status, status, path + ' ' + JSON.stringify(data))
      return data
    }
  }
  const password = 'temporary-test'
  async function enter(email: string) {
    const call = client()
    await call('/api/auth/register', { email, password })
    return call
  }
  async function staff(name: string) {
    const call = client()
    await call('/api/admin/login', { name, password })
    return call
  }
  const player = await enter('player@example.test')
  const admin = await staff('root')
  const created = await admin('/api/admin/staff', { name: 'helper', password })
  assert.equal(created.role, 'sub')
  const ops = await staff('helper')
  await ops('/api/admin/site', { version: 'forbidden', announcement: '' }, 403)
  await admin('/api/admin/site', { version: 'Alpha Test', announcement: '测试公告' })
  assert.equal((await player('/api/site')).announcement, '测试公告')
  const visitor = client()
  const appeal = await visitor('/api/support', {
    kind: 'appeal', contact: 'claimant@example.test', body: '请复查账号',
  }, 201)
  await player('/api/admin/support', undefined, 401)
  const requests = await ops('/api/admin/support')
  assert.equal(requests[0].id, appeal.id)
  assert.equal(Object.hasOwn(requests[0], 'receipt'), false)
  const resolve = { status: 'closed', reply: '处理完毕', previousStatus: 'open', previousReply: '' }
  await ops('/api/admin/support/' + appeal.id, resolve)
  await ops('/api/admin/support/' + appeal.id, resolve, 409)
  await visitor('/api/support/status', { receipt: 'wrong' }, 404)
  assert.deepEqual(await visitor('/api/support/status', { receipt: appeal.receipt }),
    { id: appeal.id, status: 'closed', reply: '处理完毕' })
  await ops('/api/auth/register', { email: 'ops@example.test', password })

  await player('/api/admin/players', undefined, 401)
  await player('/api/admin/players/1/freeze', { reason: '越权', version: 1, confirm: '1', requestId: 'deny-1' }, 401)
  const ownerSession = await admin('/api/admin/session')
  assert.equal(ownerSession.role, 'super')
  const helperSession = await ops('/api/admin/session')
  assert.equal(helperSession.role, 'sub')
  await ops('/api/admin/staff', undefined, 403)
  const listed = await ops('/api/admin/players')
  const target = listed.find((row: { account: string }) => row.account.startsWith('p***@'))
  assert.ok(target)
  assert.equal(JSON.stringify(listed).includes('player@example.test'), false)

  const detail = await ops('/api/admin/players/' + target.uid)
  const playerLogs = await ops('/api/admin/players/' + target.uid + '/logs')
  assert.equal(playerLogs.player.uid, target.uid)
  assert.equal(JSON.stringify(playerLogs).includes('player@example.test'), false)
  await ops('/api/admin/players/' + target.uid + '/profile', {
    version: detail.version,
    confirm: String(target.uid),
    requestId: 'profile-1',
    json: { username: '测试玩家', status: 'active' },
  })
  const renamed = await ops('/api/admin/players/' + target.uid)
  assert.equal(renamed.username, '测试玩家')
  detail.version = renamed.version
  await ops(
    '/api/admin/players/' + target.uid + '/freeze',
    { reason: '测试冻结', version: detail.version + 9, confirm: String(target.uid), requestId: 'bad-version' },
    400,
  )
  const freezeBody = {
    version: detail.version,
    confirm: String(target.uid),
    requestId: 'freeze-1',
    reason:'违规昵称',
    duration: 3600,
  }
  const frozen = await ops('/api/admin/players/' + target.uid + '/freeze', freezeBody)
  const again = await ops('/api/admin/players/' + target.uid + '/freeze', freezeBody)
  assert.deepEqual(again, frozen)
  const banned = await ops('/api/admin/players/' + target.uid)
  assert.equal(banned.status, 'frozen')
  assert.ok(banned.bannedUntil > Math.floor(Date.now() / 1000))
  await ops(
    '/api/admin/players/' + target.uid + '/freeze',
    { ...freezeBody, version: frozen.version, requestId: 'freeze-2' },
    400,
  )
  await player('/api/rooms', { name: '冻结房', mode: 'cpu' }, 401)
  const kicked=await player('/api/auth/me')
  assert.equal(kicked.user,null)
  assert.deepEqual(kicked.ban,{until:frozen.bannedUntil,reason:'违规昵称'})
  const refused=await player('/api/auth/login', { email: 'player@example.test', password }, 403)
  assert.deepEqual(refused.ban,kicked.ban)
  await ops('/api/admin/players/' + target.uid + '/unfreeze', {
    version: frozen.version,
    confirm: String(target.uid),
    requestId: 'unfreeze-early',
  })
  await player('/api/auth/login', { email: 'player@example.test', password })
  const audits = await admin('/api/admin/audit?object=' + encodeURIComponent('player:' + target.uid))
  assert.equal(audits.filter((row: { summary: string; result: string }) => row.summary === '封禁账号' && row.result === 'ok').length, 1)
  await ops(
    '/api/admin/players/' + target.uid + '/clear',
    { version: frozen.version, confirm: String(target.uid), requestId: 'sub-clear' },
    403,
  )
  await ops(
    '/api/admin/players/' + target.uid + '/delete',
    { version: frozen.version, confirm: String(target.uid), requestId: 'sub-delete' },
    403,
  )
  await ops('/api/admin/bulk/clear-accounts', { confirm: 'clear-accounts', requestId: 'sub-bulk' }, 403)

  const room = await ops('/api/rooms', { name: '等待房', mode: 'duel' })
  const waiting = await ops('/api/admin/rooms/' + room.code)
  const closeBody = {
    reason: '关闭空房',
    version: waiting.version,
    confirm: room.code,
    requestId: 'close-1',
  }
  await ops('/api/admin/rooms/' + room.code + '/close', closeBody)
  await ops(
    '/api/admin/rooms/' + room.code + '/close',
    { ...closeBody, version: (await ops('/api/admin/rooms/' + room.code)).version, requestId: 'close-2' },
    409,
  )

  const db = new DatabaseSync(join(dir, 'test.sqlite'))
  const side = (seat: number, secret: string) => ({
    seat,
    deck: [{ id: secret, name: '隐藏牌序', type: 'Character', cost: 1, attack: 1, defense: 1, key: seat + 1 }],
    hand: [{ id: 'HAND-' + secret, name: '隐藏手牌', type: 'Character', cost: 1, attack: 1, defense: 1, key: seat + 9 }],
    members: [null, null, null],
    entry: null,
    energy: [],
    waiting: [],
    retire: [],
    rebirth: [],
    damage: 0,
  })
  const game = {
    id: 'admin-match',
    players: [side(0, 'DECK-SECRET'), side(1, 'OTHER-SECRET')],
    va: false,
    seed: 4242424242,
    version: 2,
    phase: 'main',
    turn: 1,
    actor: 0,
    events: [],
    result: null,
    pending: { title: '隐藏选择', answers: [7], labels: ['HAND-DECK-SECRET'] },
  }
  const me = await ops('/api/auth/me')
  const foe = await player('/api/auth/me')
  const code = 'ADMINROOM001'
  const table = {
    name: '异常局',
    code,
    mode: 'duel',
    private: true,
    phase: 'playing',
    seats: [
      { uid: me.user.uid, name: me.user.username },
      { uid: foe.user.uid, name: foe.user.username },
    ],
    game,
  }
  db.prepare('INSERT INTO rooms(code,phase,data,updated) VALUES(?,?,?,?)').run(
    code,
    'playing',
    JSON.stringify(table),
    Date.now(),
  )
  const busyPlayer = await ops('/api/admin/players/' + foe.user.uid)
  assert.equal(busyPlayer.playing, true)
  assert.equal(busyPlayer.room, code)
  db.prepare('INSERT INTO room_events(code,uid,kind,at) VALUES(?,?,?,?)').run(code, me.user.uid, 'create', Date.now())
  db.prepare(
    'INSERT INTO matches(id,room,a,b,initial,engine,versions) VALUES(?,?,?,?,?,?,?)',
  ).run(game.id, code, me.user.uid, foe.user.uid, JSON.stringify(game), 'rfy-1', '{}')
  db.prepare('INSERT INTO decks(uid,title,name,cards) VALUES(?,?,?,?)').run(
    foe.user.uid,
    'va',
    '待停用',
    '[]',
  )
  const deckId = Number(db.prepare('SELECT id FROM decks WHERE name=?').get('待停用')!.id)
  db.close()

  const playing = await ops('/api/admin/rooms/' + code)
  await ops('/api/admin/rooms/' + code + '/terminate', {
    reason: '异常终止',
    version: playing.version,
    confirm: code,
    requestId: 'term-1',
  })
  const exported = await ops('/api/admin/matches/' + game.id + '/export')
  const packed = JSON.stringify(exported)
  assert.equal(packed.includes('4242424242'), false)
  assert.equal(packed.includes('DECK-SECRET'), false)
  assert.equal(packed.includes('HAND-DECK-SECRET'), false)
  assert.equal(packed.includes('隐藏选择'), false)
  const match = await ops('/api/admin/matches/' + game.id)
  const review = await ops('/api/admin/matches/' + game.id + '/review', {
    reason: '核对终局',
    version: match.version,
    confirm: game.id,
    requestId: 'review-1',
  })
  assert.equal(review.seed, 4242424242)
  assert.equal(JSON.stringify(review).includes('HAND-DECK-SECRET'), true)
  const retryBody = {
    reason: '重试归档',
    version: match.version,
    confirm: game.id,
    requestId: 'retry-1',
  }
  const retried = await ops('/api/admin/matches/' + game.id + '/retry', retryBody)
  const retriedAgain = await ops('/api/admin/matches/' + game.id + '/retry', retryBody)
  assert.deepEqual(retriedAgain, retried)
  const after = new DatabaseSync(join(dir, 'test.sqlite'))
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM archives WHERE id=?').get(game.id)!.n, 1)
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM archive_log WHERE match_id=?').get(game.id)!.n, 1)
  const saved = after.prepare('SELECT cards, version, disabled FROM decks WHERE id=?').get(deckId) as {
    cards: string
    version: number
    disabled: number
  }
  after.close()
  await ops('/api/admin/decks/' + deckId + '/disable', {
    reason: '停用问题卡组',
    version: saved.version,
    confirm: String(deckId),
    requestId: 'disable-1',
  })
  const check = new DatabaseSync(join(dir, 'test.sqlite'))
  const disabled = check.prepare('SELECT cards, version, disabled FROM decks WHERE id=?').get(deckId) as {
    cards: string
    version: number
    disabled: number
  }
  check.close()
  assert.equal(disabled.cards, saved.cards)
  assert.equal(disabled.version, saved.version)
  assert.equal(disabled.disabled, 1)
  const beforeClear = await admin('/api/admin/players/' + foe.user.uid)
  assert.ok(beforeClear.matches.length)
  await admin('/api/admin/players/' + foe.user.uid + '/clear', {
    version: beforeClear.version,
    confirm: String(foe.user.uid),
    requestId: 'clear-player-1',
  })
  const cleared = await admin('/api/admin/players/' + foe.user.uid)
  assert.deepEqual(cleared.decks, [])
  assert.deepEqual(cleared.matches, [])
  assert.equal(cleared.version, beforeClear.version + 1)
  assert.ok((await admin('/api/admin/players')).length)
  assert.equal(
    (await admin('/api/admin/rooms')).some((r: { code: string }) => r.code === code),
    false,
  )
  const leftover = await admin('/api/admin/players/' + target.uid)
  await admin('/api/admin/players/' + target.uid + '/delete', {
    version: leftover.version,
    confirm: String(target.uid),
    requestId: 'delete-player-1',
  })
  await admin('/api/admin/players/' + target.uid, undefined, 404)
  await admin('/api/admin/bulk/clear-accounts', {
    confirm: 'clear-accounts',
    requestId: 'clear-accounts-1',
  })
  assert.deepEqual(await admin('/api/admin/players'), [])
  await admin('/api/admin/bulk/clear-rooms', { confirm: 'clear-rooms', requestId: 'clear-rooms-1' })
  assert.deepEqual(await admin('/api/admin/rooms'), [])
  await admin('/api/admin/bulk/clear-records', { confirm: 'clear-records', requestId: 'clear-records-1' })
  assert.deepEqual(await admin('/api/admin/matches'), [])
})
