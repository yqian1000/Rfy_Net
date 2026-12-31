import test from 'node:test'
import assert from 'node:assert/strict'
import { act, bot, choices, createGame, shuffle, view, concede } from '../src/game.ts'

import type { Game, Piece } from '../src/game.ts'
type TestFrame = ReturnType<typeof view> & { kind: string; target?: unknown; seed?: never }
const cards = Array.from({ length: 53 }, (_, id) => ({
  id: String(id),
  name: String(id),
  type: id < 42 ? 'Character' : id < 50 ? 'Rebirth' : 'Partner',
  cost: 1,
  attack: 3,
  defense: 5,
}))
const game = (seed: number) => createGame([cards, cards], seed)
const step = (g: Game, index = 0) => act(g, g.actor, g.version, index)
const pick = (g: Game, kind: string) =>
  step(
    g,
    choices(g).findIndex((a) => a.kind === kind),
  )
function start(seed = 42) {
  const g = game(seed)
  step(g)
  step(g)
  step(g)
  return g
}
function conserve(g: Game) {
  const keys = g.players
    .flatMap((p) => [
      p.entry,
      ...p.deck,
      ...p.hand,
      ...p.energy,
      ...p.members,
      ...p.retire,
      ...p.waiting,
      ...p.rebirth,
    ])
    .filter(Boolean)
    .map((c) => c!.key)
  assert.equal(keys.length, 106)
  assert.equal(new Set(keys).size, 106)
}

test('second player charges before both draw three and reveal their entries together', () => {
  const g = game(7)
  const frames: TestFrame[] = []
  const emit = (kind: string) => frames.push({ kind, ...view(g, 0, true) })
  act(g, 0, g.version, 0, emit)
  assert.equal(frames.length, 0)
  assert.equal(view(g, 1).players[0].entry, null)
  act(g, 1, g.version, 0, emit)
  assert.deepEqual(
    frames.map((f) => f.kind),
    ['openingOrder', 'step'],
  )
  assert.equal(frames[0].first, g.first!)
  assert.ok(frames[0].players.every((p) => p.deck === 49))
  assert.equal((frames[0].players[0].hand as Piece[]).length, 3)
  assert.equal(frames[0].players[1].hand, 3)
  assert.ok(frames[1].players.every((p) => p.deck === 49))
  assert.equal((frames[1].players[0].hand as Piece[]).length, 3)
  assert.equal(frames[1].players[1].hand, 3)
  for (const seat of [0, 1]) assert.ok(view(g, seat).players.every((p) => p.entry === null))
  const second = 1 - g.first!
  assert.equal(g.actor, second)
  act(g, second, g.version, 0, emit)
  assert.deepEqual(
    frames.slice(2).map((f) => f.kind),
    ['charge', 'openingDraw', 'openingReveal', 'turn', 'draw', 'step'],
  )
  assert.ok(frames.slice(0, 4).every((f) => f.players.every((p) => p.entry === null)))
  const charged = frames[2].players[second].energy[0]
  assert.ok('type' in charged)
  assert.equal(charged.type, 'Partner')
  assert.equal(frames[2].players[g.first!].energy.length, 0)
  assert.ok(frames[2].players.every((p) => p.deck === 49))
  assert.equal(
    (frames[3].players[0].hand as Piece[]).length,
    (frames[2].players[0].hand as Piece[]).length + 3,
  )
  assert.equal(frames[3].players[1].hand, Number(frames[2].players[1].hand) + 3)
  assert.ok(frames[4].players.every((p) => p.entry?.type === 'Character' && p.deck === 46))
  assert.equal(frames[4].turn, 0)
  assert.equal(frames[5].actor, g.first!)
  assert.equal(frames[5].turn, 1)
  assert.equal(view(g, 1).players[0].entry!.key, g.players[0].entry!.key)
  conserve(g)
})

test('resuming a pre-dealt bonus save does not draw another three', () => {
  const g = game(7)
  step(g)
  step(g)
  for (const p of g.players) p.hand.push(...p.deck.splice(-3))
  step(g)
  assert.equal(g.players[g.first!].hand.length, 7)
  assert.equal(g.players[1 - g.first!].hand.length, 5)
  conserve(g)
})

test('opening, hidden zones, charge limits, stale and out-of-turn actions', () => {
  const g = game(5)
  step(g)
  assert.equal(view(g, 1).players[0].entry, null)
  step(g)
  assert.equal(g.phase, 'bonus')
  assert.equal(g.players[g.actor].hand.length, 3)
  step(g)
  const p = g.players[g.first!],
    other = g.players[1 - g.first!]
  assert.equal(p.hand.length, 7)
  assert.equal(other.energy.length, 1)
  assert.equal(view(g, g.first!).players[other.seat].hand, 5)
  assert.equal(choices(g).length, 20)
  const before = structuredClone(g)
  assert.throws(() => act(g, other.seat, g.version, 0))
  assert.throws(() => act(g, g.actor, g.version - 1, 0))
  assert.throws(() => step(g, -1))
  assert.deepEqual(g, before)
  step(g, 19)
  assert.equal(p.energy.length, 2)
  assert.deepEqual(view(g, other.seat).players[g.first!].energy[1], { rest: false })
  assert.deepEqual(view(g, g.first!).players[g.first!].energy[1], { ...p.energy[1], covered: true })
  pick(g, 'move')
  assert.equal(p.energy[1].rest, true)
  assert.ok(!p.energy[0].rest)
  pick(g, 'battle')
  assert.equal(g.turn, 2)
  assert.equal(g.phase, 'energy')
  conserve(g)
})

test('damage stacks, support rests, Entry skips Rebirth and clears it only on owner end', () => {
  const g = start(),
    d = g.players[g.actor]
  step(g)
  pick(g, 'battle')
  const p = g.players[g.actor]
  for (let i = 0; i < 2; i++)
    p.members[i] = p.deck.splice(
      p.deck.findIndex((c) => c.type === 'Character'),
      1,
    )[0]
  for (const type of ['Character', 'Rebirth', 'Rebirth'])
    d.deck.push(
      d.deck.splice(
        d.deck.findIndex((c) => c.type === type),
        1,
      )[0],
    )
  step(g)
  pick(g, 'battle')
  pick(g, 'attack')
  assert.equal(d.damage, 3)
  assert.ok(p.members[0]!.rest)
  assert.equal(choices(g).length, 2)
  const frames: TestFrame[] = []
  act(
    g,
    g.actor,
    g.version,
    choices(g).findIndex((a) => a.kind === 'attack'),
    (kind, target) => frames.push({ kind, target, ...view(g, p.seat, true) }),
  )
  assert.deepEqual(
    frames.map((f) => f.kind),
    ['attack', 'retire', 'reveal', 'set', 'reveal', 'set', 'reveal', 'step'],
  )
  assert.equal(frames[0].players[d.seat].damage, 6)
  assert.equal(frames[1].players[d.seat].entry, null)
  assert.equal(frames[2].players[d.seat].entry!.type, 'Rebirth')
  assert.equal(frames[6].players[d.seat].entry!.type, 'Character')
  assert.equal(d.damage, 0)
  assert.equal(d.retire.length, 1)
  assert.equal(d.rebirth.length, 2)
  pick(g, 'end')
  assert.equal(d.rebirth.length, 2)
  step(g)
  pick(g, 'battle')
  pick(g, 'end')
  assert.equal(d.waiting.length, 2)
  assert.ok(!p.members[0]!.rest)
  conserve(g)
})

test('PA ignores DEF, consumes partners, seventh retire closes the match', () => {
  const g = start(),
    d = g.players[g.actor]
  step(g)
  pick(g, 'battle')
  const p = g.players[g.actor]
  for (let i = 0; i < 2; i++)
    p.energy.push(
      p.hand.splice(
        p.hand.findIndex((c) => c.type === 'Partner'),
        1,
      )[0],
    )
  p.members[0] = p.deck.splice(
    p.deck.findIndex((c) => c.type === 'Character'),
    1,
  )[0]
  for (let i = 0; i < 6; i++)
    d.retire.push(
      d.deck.splice(
        d.deck.findIndex((c) => c.type === 'Character'),
        1,
      )[0],
    )
  step(g)
  pick(g, 'battle')
  pick(g, 'pa')
  assert.ok(p.energy.every((c) => c.rest))
  assert.equal(g.result!.winner, p.seat)
  assert.equal(d.retire.length, 7)
  assert.throws(() => step(g))
  conserve(g)
})

test('last draw immediately refreshes or loses', () => {
  for (const refresh of [true, false]) {
    const g = start(),
      p = g.players[g.actor]
    step(g)
    p.hand.push(...p.deck.splice(1))
    if (refresh) p.waiting.push(p.hand.pop()!)
    pick(g, 'set')
    assert.equal(p.deck.length, Number(refresh))
    assert.equal(!!g.result, !refresh)
    conserve(g)
  }
})

test('seed replay, 1000 greedy turns and 10000 random legal turns', () => {
  let rng = 17
  const random = () => (rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) / 2 ** 32
  for (const greedy of [true, false]) {
    let turns = 0,
      matches = 0,
      damage = 0
    while (turns < (greedy ? 1000 : 10000)) {
      const g = game(++matches),
        replay = game(matches)
      while (!g.result) {
        const index = greedy ? bot(g) : Math.floor(random() * choices(g).length)
        if (g.phase === 'attack' && index) damage += g.players[g.actor].entry!.attack
        step(g, index)
        conserve(g)
        if (matches === 1) step(replay, index)
        assert.ok(g.version < 2000)
      }
      if (matches === 1) assert.deepEqual(g, replay)
      turns += g.turn
    }
    console.log({ greedy, turns, matches, damagePerTurn: damage / turns, blocks: 0 })
  }
})

test('concession is final, including after restoring a snapshot', () => {
  const g = JSON.parse(JSON.stringify(start()))
  concede(g, 1 - g.actor, g.version)
  assert.equal(g.result.winner, g.actor)
  assert.throws(() => concede(g, g.actor, g.version))
  assert.deepEqual(choices(g), [])
})

test('animation checkpoints preserve turn order and conceal opposing energy', () => {
  const g = start(),
    seat = g.actor
  const frames: TestFrame[] = []
  const emit = (kind: string) => frames.push({ kind, ...view(g, 1 - seat, true) })
  act(g, seat, g.version, 19, emit)
  act(g, seat, g.version, 0, emit)
  assert.deepEqual(
    frames.map((f) => f.phase),
    ['energy', 'main', 'attack', 'end', 'end', 'standby', 'standby', 'energy'],
  )
  for (const f of frames) {
    assert.equal(typeof f.players[seat].hand, 'number')
    assert.deepEqual(f.players[seat].energy[1], { rest: false })
    assert.equal(f.seed, undefined)
  }
  assert.equal(frames.at(-1)!.actor, 1 - seat)
  assert.equal((frames.at(-1)!.players[1 - seat].hand as Piece[]).length, 6)
})

test('four-card shuffle distribution', () => {
  const state = { seed: 42 },
    counts = new Map()
  for (let i = 0; i < 24000; i++) {
    const deck = [1, 2, 3, 4]
    shuffle(state, deck)
    const key = deck.join('')
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  assert.equal(counts.size, 24)
  const chi = [...counts.values()].reduce((sum, n) => sum + (n - 1000) ** 2 / 1000, 0)
  assert.ok(chi < 41.6, String(chi))
})

test('explicit payment is atomic, uses exact instances and preserves unspent partners', () => {
  const g = start(),
    seat = g.actor,
    p = g.players[seat],
    other = g.players[1 - seat]
  step(g, 19)
  const [partner, energy] = p.energy
  const move = choices(g).findIndex((a) => a.kind === 'move')
  const pay = (index: number, keys: number[]) => act(g, seat, g.version, index, undefined, keys)
  const before = structuredClone(g)
  for (const keys of [null, [], [partner.key, energy.key], [p.hand[0].key], [other.energy[0].key], ['0']]) {
    assert.throws(() => pay(move, keys as number[]))
    assert.deepEqual(g, before)
  }
  assert.throws(() => pay(0, [energy.key]))
  assert.deepEqual(g, before)
  pay(move, [partner.key])
  assert.ok(partner.rest)
  assert.ok(!energy.rest)
  const play = choices(g).findIndex((a) => a.kind === 'play')
  assert.ok(play >= 0)
  const next = structuredClone(g)
  assert.throws(() => pay(play, [partner.key]))
  assert.deepEqual(g, next)
  pay(play, [energy.key])
  assert.ok(energy.rest)
  conserve(g)
})

test('duplicate payment keys cannot pay a two-cost character', () => {
  const g = start(),
    seat = g.actor,
    p = g.players[seat]
  step(g, 19)
  p.entry!.cost = 2
  const index = choices(g).findIndex((a) => a.kind === 'move')
  assert.equal(choices(g)[index].cost, 2)
  const keys = p.energy.map((c) => c.key)
  const before = structuredClone(g)
  assert.throws(() => act(g, seat, g.version, index, undefined, [keys[0], keys[0]]))
  assert.deepEqual(g, before)
  act(g, seat, g.version, index, undefined, keys)
  assert.ok(p.energy.every((c) => c.rest))
})

test('partner attacks accept only three distinct ready partners and keep normal energy standing', () => {
  const g = start(),
    seat = g.actor,
    p = g.players[seat]
  g.turn = 3
  g.phase = 'attack'
  const takeCharacter = () =>
    p.deck.splice(
      p.deck.findIndex((c) => c.type === 'Character'),
      1,
    )[0]
  p.members[0] = takeCharacter()
  const normal = takeCharacter()
  p.energy.push(normal, ...p.hand.splice(0, 3))
  const keys = p.energy.slice(1).map((c) => c.key)
  const pa = choices(g).findIndex((a) => a.kind === 'pa')
  assert.equal(choices(g)[pa].cost, 3)
  const before = structuredClone(g)
  for (const invalid of [keys.slice(1), [keys[0], keys[0], keys[2]], [normal.key, ...keys.slice(1)]]) {
    assert.throws(() => act(g, seat, g.version, pa, undefined, invalid))
    assert.deepEqual(g, before)
  }
  for (const viewer of [seat, 1 - seat]) {
    const energy = view(g, viewer).players[seat].energy
    assert.deepEqual(
      energy.slice(0, 3).map((c) => ('key' in c ? c.key : undefined)),
      keys,
    )
    assert.equal('id' in energy[3] ? energy[3].id : undefined, viewer === seat ? normal.id : undefined)
  }
  act(g, seat, g.version, pa, undefined, keys.reverse())
  assert.ok(p.energy.slice(1).every((c) => c.rest))
  assert.ok(!normal.rest)
  assert.ok(p.members[0]!.rest)
  conserve(g)
})
