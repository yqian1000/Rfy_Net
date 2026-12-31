import test from 'node:test'
import assert from 'node:assert/strict'
import { beginCommand, EffectRegistry, effects, when, buff, type Operations } from '../src/effect-engine.ts'
import type { Game, Piece, Side } from '../src/game.ts'
import { db, id } from '../src/va-catalog.ts'
import { programs } from '../src/va-effects.ts'
import { createGame } from '../src/game.ts'

const piece = (key: number): Piece => ({
  id: 'test',
  key,
  type: 'Character',
  name: 'test',
  attack: 1,
  defense: 1,
  cost: 1,
  rest: true,
})
const side = (seat: number): Side => ({
  seat,
  entry: piece(seat + 1),
  members: [piece(10 + seat), null, null],
  deck: [],
  hand: [],
  energy: [],
  retire: [],
  waiting: [],
  rebirth: [],
  damage: 0,
})
function game(): Game {
  return {
    players: [side(0), side(1)],
    va: false,
    seed: 1,
    turn: 2,
    phase: 'main',
    actor: 0,
    version: 0,
    events: [],
    result: null,
  }
}

test('registration rejects duplicates atomically and fails closed for unknown abilities', () => {
  const registry = new EffectRegistry<number[]>()
  registry.register(
    'one alias',
    (l) => l.push(1),
    (l) => l.push(2),
  )
  assert.throws(() => registry.register('new one', () => {}))
  assert.throws(() => registry.resolve('new', []))
  const log: number[] = []
  registry.resolve('alias', log)
  assert.deepEqual(log, [1, 2])
})

test('member reset, dynamic modifiers and bounded removal compose without a series', () => {
  const p = side(0),
    c = p.entry!,
    enemy = [piece(42)]
  const ctx: Operations = {
    p,
    c,
    buff,
    draw: () => {},
    topEnergy: () => {},
    discard: (x) => x,
    kill: (x) => x && enemy.pop(),
    pick: (list) => list[0] ?? undefined,
    revive: () => undefined,
  }
  const registry = new EffectRegistry<Operations>()
  registry.register(
    'example',
    when<Operations>(
      (x) => !!x.c.rest,
      effects.stand((x) => x.p.members),
      effects.buff((x) => x.p.members.filter(Boolean).length, 2),
    ),
    effects.remove(3, () => enemy[0]),
  )
  registry.resolve('example', ctx)
  assert.equal(p.members[0]?.rest, false)
  assert.equal(c.rest, true)
  assert.equal(c.plus, 1)
  assert.equal(c.def, 2)
  assert.equal(enemy.length, 0)
})

test('two waits replay the same command without duplicate frames or partial commits', () => {
  let g = game()
  const frames: string[] = []
  function run(index?: number) {
    const session = beginCommand(g, { kind: index === undefined ? 'skill' : 'answer', index }, [], (kind) =>
      frames.push(kind),
    )
    const { P, D, ask, frame, execute } = session
    execute(
      () => {
        P.damage++
        frame('start')
        if (ask(P, 'first', ['a', 'b']) === 'b') P.damage++
        frame('second')
        if (ask(D, 'second', ['c', 'd']) === 'c') D.damage++
      },
      () => {},
    )
    g = JSON.parse(JSON.stringify(g))
  }
  run()
  assert.equal(g.pending?.title, 'first')
  run(1)
  assert.equal(g.actor, 1)
  assert.deepEqual(g.pending?.answers, [1])
  run(0)
  assert.equal(g.pending, undefined)
  assert.deepEqual(
    g.players.map((p) => p.damage),
    [2, 1],
  )
  assert.deepEqual(frames, ['start', 'step', 'second', 'step', 'step'])
  const before = structuredClone(g)
  const session = beginCommand(g, { kind: 'skill' }, [])
  assert.throws(() =>
    session.execute(
      () => {
        session.P.damage++
        throw Error('stop')
      },
      () => {},
    ),
  )
  assert.deepEqual(g, before)
})

test('every VA spark and active print is registered, unrelated main cards stay on base rules', () => {
  const cards = [...db.values()]
  for (const card of cards) {
    const key = id({ id: card.cardNumber })
    for (const line of card.effect.split('\n')) {
      if (line.startsWith('【スパーク】')) assert.ok(programs.has('s' + key), card.cardNumber)
      if (line.startsWith('【起】'))
        assert.ok(
          programs.has('a' + key + (key === '57' && line.includes('【控え室】') ? 'w' : '')),
          card.cardNumber,
        )
    }
  }
  const partners = cards
    .filter((c) => c.type === 'Partner')
    .slice(0, 3)
    .map((c) => ({ ...c, id: c.cardNumber }))
  const deck = [...Array.from({ length: 50 }, (_, i) => piece(i)), ...partners]
  assert.equal(createGame([deck, deck], 1).va, false)
})
