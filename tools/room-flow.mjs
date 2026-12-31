import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect } from './room-client.ts'
export { connect }

export async function duel(a, b, origin, deck, first) {
  const second = await b('decks', deck)
  const { code } = await a('rooms', { mode: 'duel', name: '公开测试' })
  assert.ok((await b('rooms?q=' + code)).some((t) => t.code === code))
  const left = await connect(a, origin, code)
  const right = await connect(b, origin, code)
  try {
    assert.equal(right.state.seat, 1)
    await assert.rejects(right.send('ready', { deck: first.id, version: 2 }))
    await left.send('ready', { deck: first.id, version: 2 })
    const start = await right.send('ready', { deck: second.id, version: second.version })
    assert.equal(start.game.actor, 1)
    assert.deepEqual(start.game.actions, [])
    assert.equal(typeof start.game.players[1].hand, 'number')
    const { id, version } = start.game
    const action = { id, version, index: 0 }
    await assert.rejects(right.send('act', { action }))
    const request = randomUUID()
    const one = await left.send('act', { action }, request)
    const again = await left.send('act', { action }, request)
    assert.equal(again.game.version, one.game.version)
    await assert.rejects(left.send('act', { action }))
    const opponent = (await right.send('sync')).game
    assert.equal(opponent.players[1].entry, null)
    assert.equal(opponent.actor, 0)
    const two = await right.send('act', { action: { ...action, version: opponent.version } })
    assert.ok(two.game.frames.length)
    assert.equal(two.game.players[1].entry, null)
    const done = await right.send('act', { action: { id, version: two.game.version, concede: true } })
    assert.equal(done.game.result.winner, 1)
    assert.equal((await a('matches/' + id)).at(-1).result.winner, 0)
    assert.equal((await b('matches')).filter((m) => m.id === id).length, 1)
  } finally {
    await Promise.all([left.room.leave(), right.room.leave()])
  }
}
