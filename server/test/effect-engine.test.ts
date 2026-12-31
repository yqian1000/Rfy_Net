import test from 'node:test'
import assert from 'node:assert/strict'
import {
  after,
  beginCommand,
  EffectRegistry,
  effects,
  when,
  buff,
  type Operations,
} from '../src/effect-engine.ts'
import type { Game, Piece, Side } from '../src/game.ts'
import { db, id } from '../src/va-catalog.ts'
import { matchesCard, named } from '../src/effect-selectors.ts'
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

test('names use literal substrings, traits use whole entries, stat bounds are inclusive', () => {
  const c = { ...piece(1), name: '夏の 赫の涙月 菫の暁風 SP', cost: 4, attack: 6, defense: 8 }
  assert.ok(named(c, '赫の涙月 菫の暁風'))
  assert.ok(!named(c, '赫の涙月 別名'))
  assert.ok(named(c, '別名', '菫の暁風'))
  assert.ok(!named(c, ''))
  const rule = {
    nameAny: ['菫の暁風'],
    attributeAny: ['重桜'],
    cost: { min: 4 },
    attack: 6,
    defense: { max: 8 },
  }
  assert.ok(matchesCard(c, rule, ['音楽', '重桜']))
  assert.ok(!matchesCard(c, rule, ['重桜学園']))
  assert.ok(!matchesCard(c, rule, ['重桜 ']))
  assert.ok(!matchesCard(c, rule, null))
  assert.ok(!matchesCard({ ...c, cost: 3 }, rule, ['重桜']))
  assert.ok(!matchesCard({ ...c, name: '別名' }, rule, ['重桜']))
  assert.ok(!matchesCard({ ...c, mask: [1, 1, 1] }, rule, ['重桜']))
  assert.ok(!matchesCard(c, { attributeAll: ['音楽', '重桜'] }, ['重桜']))
  const va = { ...c, id: 'KGND/001B-003[VA]' }
  assert.ok(matchesCard(va, { attributeAny: ['かぎなど学園'] }))
  assert.ok(!matchesCard(va, { attributeAny: ['学園'] }))
})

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

test('only dependent clauses stop on failure; partial and zero results are explicit', () => {
  for (const [requested, affected] of [
    [0, 0],
    [2, 0],
    [2, 1],
    [2, 2],
  ]) {
    for (const requirement of ['all', 'any'] as const) {
      const registry = new EffectRegistry<string[]>()
      registry.register(
        'example',
        after<string[]>(
          (events) => {
            events.push('attempt')
            return { requested, affected }
          },
          requirement,
          (events) => events.push('dependent'),
        ),
        (events) => events.push('independent'),
      )
      const events: string[] = []
      registry.resolve('example', events)
      const applied = affected === 2 || (requirement === 'any' && affected === 1)
      assert.deepEqual(events, applied ? ['attempt', 'dependent', 'independent'] : ['attempt', 'independent'])
    }
  }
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
    when<Operations>(() => false, effects.buff(100)),
    effects.buff(2),
  )
  registry.resolve('example', ctx)
  assert.equal(p.members[0]?.rest, false)
  assert.equal(c.rest, true)
  assert.equal(c.plus, 3)
  assert.equal(c.def, 2)
  assert.equal(enemy.length, 0)
  const selected = piece(43)
  assert.deepEqual(effects.remove(1, () => selected)(ctx), { requested: 1, affected: 0 })
  enemy.push(selected)
  assert.deepEqual(effects.remove(3, () => enemy[0])(ctx), { requested: 3, affected: 1 })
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
