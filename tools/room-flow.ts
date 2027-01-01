import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect } from './room-client.ts'
export { connect }

import type { Deck, TableInfo } from '@rfy/contracts'
type Api = <T = unknown>(path: string, body?: unknown) => Promise<T>
export async function duel(a: Api, b: Api, origin: string, deck: Deck, first: { id: number }) {
  const second = await b<Required<Deck>>('decks', deck)
  const { code } = await a<TableInfo>('rooms', {
    mode: 'duel',
    name: '公开测试',
  })
  assert.ok((await b<TableInfo[]>('rooms?q=' + code)).some((t) => t.code === code))
  const left = await connect(a, origin, code)
  const right = await connect(b, origin, code)
  try {
    assert.equal(right.state.seat, 1)
    await assert.rejects(right.send('ready', { deck: first.id, version: 2 }))
    await left.send('ready', { deck: first.id, version: 2 })
    const opening = await right.send('ready', {
      deck: second.id,
      version: second.version,
    })
    assert.equal(opening.game.phase, 'opening')
    const firstChoice = (await left.send('sync')).game
    const selected = firstChoice.starters[0].id
    await left.send('act', {
      action: { id: firstChoice.id!, version: firstChoice.version, index: 0 },
    })
    const secondChoice = (await right.send('sync')).game
    const start = await right.send('act', {
      action: { id: secondChoice.id!, version: secondChoice.version, index: 0 },
    })
    assert.equal(start.game.phase, 'bonus')
    const [active, waiting] = start.game.actor === 0 ? [right, left] : [left, right]
    const hidden = (await waiting.send('sync')).game
    assert.deepEqual(hidden.actions, [])
    assert.equal(typeof hidden.players[1].hand, 'number')
    assert.equal(hidden.players[1].entry, null)
    const { id, version } = start.game
    assert.ok(id)
    const action = { id, version, index: 0 }
    await assert.rejects(waiting.send('act', { action }))
    const request = randomUUID()
    const one = await active.send('act', { action }, request)
    const again = await active.send('act', { action }, request)
    assert.equal(again.game.version, one.game.version)
    await assert.rejects(active.send('act', { action }))
    const opponent = (await waiting.send('sync')).game
    assert.equal(opponent.players[1].entry?.id, active === left ? selected : secondChoice.starters[0].id)
    assert.equal(opponent.actor, 0)
    assert.ok(one.game.frames.length)
    const done = await right.send('act', {
      action: { id, version: opponent.version, concede: true },
    })
    assert.equal(done.game.result!.winner, 1)
    assert.equal((await a<{ result: { winner: number } }[]>('matches/' + id)).at(-1)!.result.winner, 0)
    assert.equal((await b<{ id: string }[]>('matches')).filter((m) => m.id === id).length, 1)
    const offered = await left.send('rematch', { matchId: id })
    assert.equal(offered.game.id, id)
    await right.send('decline', { matchId: id })
    await right.send('rematch', { matchId: id })
    const next = await left.send('rematch', { matchId: id })
    assert.notEqual(next.game.id, id)
    assert.equal(next.game.phase, 'opening')
    await assert.rejects(right.send('rematch', { matchId: id }))
    const leftGame = await right.send('leave', { matchId: next.game.id })
    assert.equal(leftGame.game.result?.winner, 1)
    assert.equal(leftGame.game.result?.reason, '离开房间')
    assert.ok(!(await a<TableInfo[]>('rooms')).some((r) => r.code === code))
  } finally {
    await Promise.all([left.room.leave(), right.room.leave()])
  }
}
