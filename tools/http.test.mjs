import { duel } from './room-flow.mjs'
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
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  let child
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
  async function start(entry = 'server/src/main.js') {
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
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('startup')
      }),
    ])
  }
  await start(process.env.RFY_LEGACY_ENTRY)
  function client() {
    let cookie = ''
    return async (path, body, status = 200, method = body ? 'POST' : 'GET') => {
      const res = await fetch(origin + '/api/' + path, {
        method,
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      const data = res.status === 204 ? null : await res.json()
      assert.equal(res.status, status, path + ' ' + data?.error)
      return data
    }
  }
  const a = client(),
    b = client()
  const credentials = { email: 'first@example.test', password: 'temporary-test' }
  await a('auth/register', credentials)
  await b('auth/register', { ...credentials, email: 'second@example.test' })
  await a('decks/import', { code: '!' }, 422)
  const series = (await a('series')).find((t) => t.id === 'va')
  const pool = await a('cards?title=va')
  const cards = fixture(pool)
  assert.deepEqual(inspectDeck(new Map(pool.map((c) => [c.id, c])), cards, series.rules), {
    canSave: true,
    errors: [],
  })
  const deck = { name: 'VA', title: 'va', cards }
  await a('decks', { ...deck, cards: [cards[0], cards[0]] }, 400)
  const saved = await a('decks', deck)
  const path = 'decks/' + saved.id
  await a(path, { ...deck, version: saved.version }, 200, 'PUT')
  await a(path, { ...deck, version: saved.version }, 409, 'PUT')
  assert.deepEqual(await b('decks'), [])
  await b(path, { ...deck, version: 2 }, 409, 'PUT')
  await duel(a, b, origin, deck, saved)
  const command = { start: true, deck: saved.id }
  await b('practice', command, 400)
  const game = await a('practice', command)
  assert.ok(game.va && game.starters.length)
  assert.equal(await b('practice'), null)
  const action = { id: game.id, version: game.version, index: 0 }
  const next = await a('practice', action)
  await a('practice', action, 400)
  await stop()
  await start()
  assert.deepEqual(await a('practice'), { ...next, frames: [] })
  await a('auth/session', undefined, 204, 'DELETE')
  await a('decks', undefined, 401)
  await a('auth/login', credentials)
  assert.equal((await a('practice')).id, game.id)
})
import { fixture } from './fixture.mjs'
