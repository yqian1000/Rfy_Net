import { DatabaseSync } from 'node:sqlite'
import { duel, connect } from './room-flow.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { inspectDeck } from '@rfy/deck-rules'

test('HTTP account isolation, validated deck, stale version, persisted practice and logout', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rfy-http-'))
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address() as import('node:net').AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  let child: import('node:child_process').ChildProcess
  async function stop() {
    if (child?.exitCode === null && child.signalCode === null) {
      const end = once(child, 'exit')
      child.kill()
      await end
    }
  }
  t.after(async () => {
    await stop()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  async function start(entry = 'server/src/main.ts') {
    child = spawn(process.execPath, [entry], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        ...process.env,
        NODE_ENV: 'test',
        RFY_TEST_DB: join(dir, 'test.sqlite'),
        APP_ORIGIN: origin,
        WEB_ORIGIN: origin,
        PORT: String(port),
      },
    })
    await Promise.race([
      once(child.stdout!, 'data'),
      once(child, 'exit').then(() => {
        throw Error('startup')
      }),
    ])
  }
  await start()
  function client() {
    let cookie = ''
    return async (path: string, body?: unknown, status = 200, method = body ? 'POST' : 'GET') => {
      const res = await fetch(origin + '/api/' + path, {
        method,
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie')!.split(';')[0]
      const data = res.status === 204 ? null : await res.json()
      assert.equal(res.status, status, path + ' ' + data?.error)
      return data
    }
  }
  const a = client(),
    b = client()
  const credentials = {
    username: '测试玩家',
    email: 'first@example.test',
    password: 'temporary-test',
  }
  await a('auth/register', credentials)
  await b('auth/register', { ...credentials, email: 'second@example.test' })
  await a('rooms/presence', {})
  assert.equal((await a('rooms/presence', { count: true })).online, 1)
  assert.equal((await b('rooms/presence', { count: true })).online, 2)
  await a('decks/import', { code: '!' }, 422)
  const series = (await a('series')).find((t: { id: string }) => t.id === 'va')
  const pool: import('../server/src/types.ts').PoolCard[] = await a('cards?title=va')
  const cards = fixture(pool)
  assert.deepEqual(inspectDeck(new Map(pool.map((c) => [c.id, c])), cards, series.rules), {
    canSave: true,
    errors: [],
  })
  const deck = { name: 'VA', title: 'va', cards }
  await a('decks', { ...deck, cards: [cards[0], cards[0]] }, 400)
  const draft = await a('decks', { ...deck, starter: cards.at(-1)![0] })
  assert.deepEqual(draft.errors, [])
  assert.equal((await a('auth/me')).user.username, credentials.username)
  const saved = await a('decks', deck)
  const highest = cards
    .map(([id]) => pool.find((c) => c.id === id)!)
    .sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1))[0]
  assert.equal((await a('decks'))[0].cover, highest.id)
  const path = 'decks/' + saved.id
  await a(path, { ...deck, version: saved.version }, 200, 'PUT')
  await a(path, { ...deck, version: saved.version }, 409, 'PUT')
  assert.deepEqual(await b('decks'), [])
  await b(path, { ...deck, version: 2 }, 409, 'PUT')
  const [matchA, matchB] = await Promise.all([a('rooms/match', {}), b('rooms/match', {})])
  assert.equal(matchA.code, matchB.code)
  assert.equal(matchA.seats.length, 2)
  assert.equal(matchA.turnSeconds, 600)
  assert.equal((await a('site')).online, 2)
  assert.equal((await a('site')).rooms, 1)
  await duel(a, b, origin, deck, saved)
  // Backdate a real disconnected seat in this test's isolated SQLite file.
  const resumeRoom = await a('rooms', { name: '断线重连', mode: 'duel' })
  const host = await connect(a, origin, resumeRoom.code)
  const guest = await connect(b, origin, resumeRoom.code)
  const guestDeck = (await b('decks'))[0]
  await host.send('ready', { deck: saved.id, version: 2 })
  await guest.send('ready', { deck: guestDeck.id, version: guestDeck.version })
  const report = { kind: 'report', body: '请检查开局', matchId: guest.state.game.id, version: guest.state.game.version }
  await a('support', report, 201)
  await client()('support', report, 401)
  await guest.room.leave()
  try {
    const delay = () => new Promise((resolve) => setTimeout(resolve, 100))
    for (let i = 0; i < 20 && host.state.table.seats[1].online; i++) await delay()
    const testDb = new DatabaseSync(join(dir, 'test.sqlite'))
    try {
      const update = testDb.prepare(
        "UPDATE rooms SET data=json_set(data,'$.seats[1].offlineSince',?) WHERE code=? AND json_extract(data,'$.seats[1].offlineSince') IS NOT NULL",
      )
      assert.equal(update.run(Date.now() - 91000, resumeRoom.code).changes, 1)
    } finally {
      testDb.close()
    }
    await new Promise((resolve) => setTimeout(resolve, 3300))
    assert.equal(host.state.table.phase, 'playing')
    assert.equal(host.state.table.deadline, undefined)
    assert.ok((await b('rooms')).some((r: import('@rfy/contracts').TableInfo) => r.mine && r.code === resumeRoom.code))
    const back = await connect(b, origin, resumeRoom.code)
    assert.equal(back.state.game.id, report.matchId)
    assert.equal(back.state.game.version, report.version)
    assert.ok(back.state.table.deadline)
    await back.room.leave()
  } finally {
    await host.room.leave()
  }
  await b('rooms/join', { code: resumeRoom.code }, 400)
  const doubleLoss = { winner: -1, doubleLoss: true, reason: '双方掉线，双败' }
  for (const player of [a, b]) {
    const replay = await player('matches/' + report.matchId)
    assert.deepEqual(replay.at(-1).result, doubleLoss)
    const history = await player('matches')
    assert.deepEqual(history.find((m: { id: string }) => m.id === report.matchId)?.result, doubleLoss)
  }
  const timed = await a('rooms', { name: '回合时限', mode: 'duel', turnSeconds: 1 })
  const timedHost = await connect(a, origin, timed.code)
  const timedGuest = await connect(b, origin, timed.code)
  try {
    await timedHost.send('ready', { deck: saved.id, version: 2 })
    await timedGuest.send('ready', { deck: guestDeck.id, version: guestDeck.version })
    assert.equal(timedGuest.state.table.turnSeconds, 1)
    const loser = timedGuest.state.game.actor
    const matchId = timedGuest.state.game.id
    for (let i = 0; i < 60 && !timedGuest.state.game.result; i++)
      await new Promise((resolve) => setTimeout(resolve, 100))
    assert.deepEqual(timedGuest.state.game.result, { winner: 1 - loser, reason: '回合超时' })
    const replay = await b('matches/' + matchId)
    assert.deepEqual(replay.at(-1).result, timedGuest.state.game.result)
  } finally {
    await timedHost.room.leave()
    await timedGuest.room.leave()
  }
  const thCards = fixture(await a('cards?title=th'), 'TH/')
  const th = await a('decks', { name: 'TH', title: 'th', cards: thCards })
  assert.deepEqual(th.errors, [])
  const thRoom = await a('rooms', { name: 'TH', mode: 'cpu' })
  const thPlayer = await connect(a, origin, thRoom.code)
  try {
    const { game } = await thPlayer.send('ready', { deck: th.id, version: th.version })
    assert.ok(game.va && game.starters.length && game.starters.every((c) => c.id.startsWith('TH/')))
    await thPlayer.send('act', { action: { id: game.id!, version: game.version, index: 0 } })
  } finally {
    await thPlayer.room.leave()
  }
  await a('practice', undefined, 404)
  const { code } = await a('rooms', { name: '测试房', mode: 'cpu' })
  assert.ok(!(await b('rooms')).some((r: import('@rfy/contracts').TableInfo) => r.code === code))
  await b('rooms/join', { code }, 400)
  const player = await connect(a, origin, code)
  const { game } = await player.send('ready', { deck: saved.id, version: 2 })
  assert.ok(game.va && game.starters.length && game.actor === 0)
  await b('support', { ...report, matchId: game.id, version: game.version }, 400)
  const action = { id: game.id!, version: game.version, index: 0 }
  const next = await player.send('act', { action })
  await assert.rejects(player.send('act', { action }))
  await player.room.leave()
  const { user } = await a('auth/me')
  await stop()
  const db = new DatabaseSync(join(dir, 'test.sqlite'))
  const legacy = JSON.parse(String(db.prepare('SELECT data FROM rooms WHERE code=?').get(code)!.data)).game
  legacy.id = 'legacy-copy'
  db.exec('CREATE TABLE practice(uid INTEGER PRIMARY KEY,state TEXT NOT NULL)')
  db.prepare('INSERT INTO practice VALUES(?,?)').run(user.uid, JSON.stringify(legacy))
  db.close()
  await start()
  const migrated = new DatabaseSync(join(dir, 'test.sqlite'), {
    readOnly: true,
  })
  const imported = migrated.prepare('SELECT code FROM imported_practice WHERE uid=?').get(user.uid)!
  migrated.close()
  const restored = await connect(a, origin, String(imported.code))
  assert.equal(restored.state.game.id, legacy.id)
  assert.equal(restored.state.game.version, legacy.version)
  await restored.room.leave()
  const resumed = await connect(a, origin, code)
  assert.deepEqual(resumed.state.game, { ...next.game, frames: [] })
  await resumed.room.leave()
  await a('auth/session', undefined, 204, 'DELETE')
  await a('decks', undefined, 401)
  await a('auth/login', credentials)
  assert.ok(!(await a('rooms')).some((r: import('@rfy/contracts').TableInfo) => r.code === code))
})
import { fixture } from './fixture.ts'
