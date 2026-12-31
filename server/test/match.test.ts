import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
process.env.NODE_ENV = 'test'
process.env.RFY_TEST_DB = ':memory:'
const { startMatch, advance, snapshot, replay } = await import('../src/match.ts')
const { bot } = await import('../src/game.ts')
const { transaction, beginMatch, record, history } = await import('../src/archive.ts')
const { db } = await import('../src/store.ts')
const rows: import('../src/va-catalog.ts').Print[] = JSON.parse(
  readFileSync(new URL('../data/va/cards.json', import.meta.url), 'utf8'),
)
const card = (r: (typeof rows)[number]) => ({ ...r, id: r.cardNumber })
const deck = [
  ...Array(50).fill(card(rows.find((c) => c.type === 'Character' && c.cost <= 2)!)),
  ...rows
    .filter((c) => c.type === 'Partner')
    .slice(0, 3)
    .map(card),
]
test('a catalog trait containing punctuation stays a single attribute', async () => {
  const { attributes } = await import('../src/attributes.ts')
  const pool: import('../src/types.ts').Row[] = JSON.parse(
    readFileSync(new URL('../data/gp/cards.json', import.meta.url), 'utf8'),
  )
  const row = pool.find((x) => x.cardNumber === 'BD/001B-061')!
  assert.deepEqual(attributes(row), ['ハロー、ハッピーワールド！', '音楽'])
})

test('two-seat VA projection, stale action isolation and verified archive', () => {
  let g = startMatch([deck, deck], 123)
  const id = g.id
  assert.ok(id)
  beginMatch(g, 1, 2, 'sample')
  for (let n = 0; n < 15 && !g.result; n++) {
    const seat = g.actor,
      other = snapshot(g, 1 - seat)
    assert.equal(other.actor, 1)
    assert.deepEqual(other.actions, [])
    assert.equal(typeof other.players[1].hand, 'number')
    const command = { id, version: g.version, index: bot(g) }
    const next = advance(g, seat, command, false)
    assert.throws(() => advance(next.game, seat, command, false))
    transaction(() => record(next.game, next.steps, 'step' + n))
    g = JSON.parse(JSON.stringify(next.game))
  }
  if (!g.result) {
    const next = advance(g, 1, { id, version: g.version, concede: true }, false)
    transaction(() => record(next.game, next.steps, 'finish'))
    g = next.game
  }
  const { initial, actions } = history(id)
  assert.deepEqual(JSON.parse(JSON.stringify(replay(initial, actions))), JSON.parse(JSON.stringify(g)))
  assert.equal(db.prepare('SELECT count(*) n FROM archives').get()?.n, 1)
  assert.equal(snapshot(g, 1).result!.winner, 1 - g.result!.winner)
})
