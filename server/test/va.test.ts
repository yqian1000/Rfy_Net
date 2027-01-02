import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { act, choices, createGame, view, bot } from '../src/game.ts'
import type { Print } from '../src/va-catalog.ts'
import type { Game, Piece } from '../src/game.ts'
const rows: Print[] = JSON.parse(readFileSync(new URL('../data/va/cards.json', import.meta.url), 'utf8'))
const entities = Object.values(Object.groupBy(rows, (c) => c.entityNumber)).map((g) => g![0])
let next = 200
const card = (row: Print | undefined): Piece => {
  assert.ok(row)
  const { type, attack, defense, name, cost } = row
  return { type, attack, defense, name, cost, key: next++, id: row.cardNumber }
}
const b = (n: number) =>
  card(entities.find((c) => c.entityNumber === 'KGND/001B-' + String(n).padStart(3, '0')))
function setup() {
  const deck = [
    ...Array.from({ length: 50 }, () => b(12)),
    ...rows
      .filter((c) => c.type === 'Partner')
      .slice(0, 3)
      .map(card),
  ]
  deck[0] = card(rows.find((c) => c.type === 'Character' && c.cost <= 2))
  const g = createGame([deck, deck], 5)
  assert.ok(g.va)
  g.turn = 2
  g.phase = 'main'
  for (const p of g.players) {
    p.entry = p.deck.pop()!
    p.energy = [...p.hand.splice(0), ...p.deck.splice(-14)]
    p.hand = p.deck.splice(-3)
    p.retire = p.deck.splice(-5)
    p.members = [b(12), b(12), null]
    p.waiting = [b(12), b(96)]
    p.rebirth = [b(96)]
  }
  return g
}
function choose(g: Game, kind: string) {
  const index = choices(g).findIndex((a) => a.kind === kind)
  assert.ok(index >= 0, kind)
  act(g, g.actor, g.version, index)
}
function finish(g: Game) {
  for (let i = 0; g.pending && i < 40; i++) {
    const saved = JSON.parse(JSON.stringify(g))
    assert.equal(view(g, 1 - g.actor).actions.length, 0)
    act(saved, saved.actor, saved.version, 0)
    act(g, g.actor, g.version, 0)
    assert.equal(JSON.stringify(saved), JSON.stringify(g))
  }
  assert.ok(!g.pending)
}
test('activation precedes face-down transformation and preserves prior frame', () => {
  const g = setup(),
    c = b(19),
    frames: {
      kind: string
      target: unknown
      players: ReturnType<typeof view>['players']
    }[] = []
  g.players[0].members[0] = c
  act(
    g,
    0,
    g.version,
    choices(g).findIndex((a) => a.source === c.key),
    (kind, target, state = g) => {
      frames.push({ kind, target, ...view(state, 0, true) })
    },
  )
  assert.deepEqual(
    frames.map((f) => f.kind),
    ['activate', 'flip', 'step'],
  )
  assert.equal((frames[0].target as { key: number }).key, c.key)
  assert.equal(frames[0].players[0].members[0]!.mask, undefined)
  assert.deepEqual(frames[1].players[0].members[0]!.mask, [1, 1, 1])
})
test('response prompts expose only legal hand cards to the decision maker', () => {
  for (const block of [true, false]) {
    const g = setup(),
      p = g.players[0],
      d = g.players[1],
      c = b(block ? 27 : 88)
    d.hand.push(c)
    if (block) g.phase = 'attack'
    else p.deck.push(b(21))
    choose(g, block ? 'attack' : 'move')
    if (!block) act(g, 0, g.version, 0)
    const { actions } = view(g, 1)
    assert.equal(actions.length, 2)
    assert.equal(actions[0].response, block ? '阻挡' : '取消')
    assert.equal(actions[0].candidate!.key, c.key)
    assert.equal(actions[0].candidate!.field, false)
    assert.equal(actions[0].candidate!.zone, 'hand')
    assert.equal(actions[1].candidate, undefined)
    assert.deepEqual(view(g, 0).actions, [])
    const frames: number[] = [],
      effects: string[] = []
    act(g, 1, g.version, 0, (kind, target) => {
      if (kind === 'blocked' || kind === 'cancelled') effects.push(kind)
      if (kind === 'activate') {
        assert.ok(
          target &&
            typeof target === 'object' &&
            'effectText' in target &&
            typeof target.effectText === 'string' &&
            'key' in target &&
            typeof target.key === 'number',
        )
        assert.ok(target.effectText.startsWith(block ? '【ブロッカー】' : '【キャンセル】'))
        frames.push(target.key)
      }
    })
    assert.deepEqual(frames, [c.key])
    assert.deepEqual(effects, [block ? 'blocked' : 'cancelled'])
  }
})
test('waiting and Rebirth skills use instance keys; single off-board choice survives reload', () => {
  const g = setup(),
    p = g.players[0],
    x = b(94),
    y = b(23)
  p.waiting.push(y)
  p.rebirth.push(x)
  const skills = choices(g).filter((a) => a.kind === 'skill')
  assert.ok(skills.some((a) => a.zone === 'waiting' && a.source === y.key))
  assert.ok(skills.some((a) => a.zone === 'rebirth' && a.source === x.key))
  p.energy = p.energy.filter((c) => c.type !== 'Partner').concat(p.energy[0])
  act(
    g,
    0,
    g.version,
    choices(g).findIndex((a) => a.source === y.key),
  )
  const saved = JSON.parse(JSON.stringify(g))
  assert.equal(view(saved, 0).actions[0].candidate!.key, p.energy.at(-1)!.key)
  assert.equal(view(saved, 0).actions[0].candidate!.zone, 'energy')
  assert.equal(view(saved, 1).prompt, undefined)
})
test('all VA spark and activation routes including parallel prints', () => {
  let sparks = 0,
    skills = 0
  for (const row of rows)
    for (const line of row.effect.split('\n')) {
      const g = setup(),
        p = g.players[0],
        c = card(row)
      if (line.startsWith('【スパーク】')) {
        if (row.entityNumber === 'KGND/001B-015') p.members[1] = null
        if (row.entityNumber === 'KGND/001B-007') g.players[1].retire.pop()
        if (row.entityNumber === 'KGND/001B-026') p.hand.push(b(18))
        if (row.entityNumber === 'KGND/001B-065') g.players[1].members[0]!.rest = true
        p.deck.push(c)
        choose(g, 'move')
        finish(g)
        sparks++
      } else if (line.startsWith('【起】')) {
        if (line.includes('【メンバー】')) p.members[0] = c
        else if (line.includes('【手札】')) p.hand.push(c)
        else if (line.includes('【控え室】')) p.waiting.push(c)
        else if (c.type === 'Rebirth') p.rebirth.push(c)
        else p.entry = c
        const index = choices(g).findIndex((a) => a.source === c.key)
        assert.ok(index >= 0, row.cardNumber)
        act(g, 0, g.version, index)
        finish(g)
        skills++
      } else continue
      assert.ok(
        g.events.some((x) => x.text === '发动 · ' + c.name),
        row.cardNumber,
      )
    }
  assert.ok(sparks >= 52 && skills >= 25)
})
test('seventh retire can recover before defeat', () => {
  const g = setup(),
    p = g.players[0]
  p.retire.push(b(12), b(12))
  p.deck.push(b(95))
  choose(g, 'move')
  finish(g)
  assert.equal(g.players[0].retire.length, 6)
  assert.equal(g.result, null)
})
test('block stops damage but not partner attack retirement', () => {
  for (const kind of ['attack', 'pa']) {
    const g = setup()
    g.phase = 'attack'
    g.players[1].hand = [b(27)]
    choose(g, kind)
    assert.equal(g.actor, 1)
    assert.equal(!!g.players[0].entry?.partnerAttack, kind === 'pa')
    finish(g)
    assert.equal(g.players[0].entry?.partnerAttack, undefined)
    assert.equal(g.players[1].damage, 0)
    assert.equal(g.players[1].retire.length, kind === 'pa' ? 6 : 5)
  }
})
test('counter-cancel restores draw, isolated from next spark', () => {
  const g = setup(),
    p = g.players[0]
  p.deck.push(b(21))
  p.hand = [b(101)]
  g.players[1].hand = [b(88)]
  choose(g, 'move')
  act(g, 0, g.version, 0)
  act(g, 0, g.version, 1)
  finish(g)
  assert.equal(g.players[0].hand.length, 1)
  assert.equal(g.players[0].hand[0].id, b(12).id)
  assert.equal(g.players[1].hand.length, 0)
})
test('Q233 effect placement bypasses spark and Q386 short reveals stay in deck', () => {
  const g = setup(),
    p = g.players[0]
  p.members[0] = b(1)
  p.members[1] = b(11)
  p.retire = [b(5), b(6), b(7)]
  p.deck = [b(12), b(21)]
  const hand = p.hand.length
  choose(g, 'skill')
  finish(g)
  assert.equal(g.players[0].entry!.id, b(21).id)
  assert.equal(g.players[0].hand.length, hand)
  assert.ok(g.players[0].deck.length > 0)
})
test('Q137 entry movement ability precedes refill', () => {
  const g = setup(),
    p = g.players[0]
  p.entry = b(44)
  p.deck.push(b(21))
  choose(g, 'move')
  finish(g)
  assert.equal(g.players[0].energy.length, p.energy.length + 1)
  assert.ok(g.events[0].text.includes(p.entry.name))
  assert.equal(g.players[0].hand.length, p.hand.length + 1)
})
test('Q239 soul selection is scoped to the current activation', () => {
  const g = setup(),
    p = g.players[0]
  p.entry!.souls = [b(21)]
  p.rebirth = [b(94)]
  p.deck.push(b(12), b(12))
  choose(g, 'skill')
  finish(g)
  assert.equal(g.players[0].entry!.souls!.length, 3)
  assert.equal(g.players[0].hand.length, p.hand.length)
})
test('mixed VA decks conserve all instances across 80 seeded games', () => {
  const all = entities.map(card),
    pool = (t: string) => all.filter((c) => c.type === t)
  let seed = 25
  const rnd = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n
  const deck = () =>
    ['Character', 'Rebirth', 'Partner'].flatMap((t, i) =>
      Array.from({ length: [42, 8, 3][i] }, (_, j) => pool(t)[j ? rnd(pool(t).length) : 0]),
    )
  for (let i = 0; i < 80; i++) {
    const g = createGame([deck(), deck()], i)
    assert.ok(g.va)
    for (let j = 0; j < 500 && !g.result; j++) {
      const l = choices(g),
        index = g.pending ? rnd(l.length) : g.phase === 'main' && rnd(3) ? rnd(l.length) : bot(g)
      try {
        act(g, g.actor, g.version, index)
        const cards = g.players.flatMap((p) =>
          [p.entry, ...p.hand, ...p.members, ...p.deck, ...p.retire, ...p.waiting, ...p.energy, ...p.rebirth]
            .filter((c): c is Piece => !!c)
            .flatMap((c) => [c, ...(c.souls || [])]),
        )
        if (cards.length !== 106 || new Set(cards.map((c) => c.key)).size !== 106)
          throw Error('lost ' + cards.length)
      } catch (e) {
        console.log(i, j, l[index], g.events.slice(-4))
        throw e
      }
    }
    if (!g.result) throw Error('timeout')
  }
})

test('spark prompts distinguish mandatory, optional and branching effects', () => {
  for (const n of [21, 15, 49]) {
    const g = setup(),
      c = b(n)
    if (n === 15) g.players[0].members[1] = null
    g.players[0].deck.push(c)
    choose(g, 'move')
    const saved = JSON.parse(JSON.stringify(g))
    const actions = view(saved, 0).actions
    if (n === 15) assert.ok(!actions[0].ability)
    else {
      assert.equal(actions[0].ability!.id, c.id)
      assert.match(actions[0].ability!.text, /【スパーク】/)
    }
    assert.deepEqual(
      actions.map((a) => a.label),
      n === 21
        ? ['发动']
        : n === 15
          ? ['成员 3', '跳过']
          : ['从休息室选择一名角色登场到成员区', '本回合此角色 ATK +4'],
    )
    const frames: string[] = []
    act(saved, 0, saved.version, actions.length - 1, (k) => frames.push(k))
    assert.equal(frames.includes('activate'), n !== 15)
    if (n === 49) assert.equal(saved.players[0].entry!.attack, c.attack + 6)
  }
})
test('same card selects the matching activation by zone', () => {
  const g = setup(),
    p = g.players[0]
  p.members[0] = b(57)
  p.waiting.push(b(57))
  const skills = choices(g).filter((a) => a.kind === 'skill')
  assert.match(skills.find((a) => a.zone === 'members')!.ability!.text, /【メンバー】/)
  assert.match(skills.find((a) => a.zone === 'waiting')!.ability!.text, /【控え室】/)
})

test('declining a once-per-turn trigger preserves the use and the opposing members', () => {
  const g = setup(),
    p = g.players[0]
  p.entry = b(9)
  g.phase = 'attack'
  g.players[1].retire.pop()
  choose(g, 'pa')
  assert.deepEqual(
    choices(g).map((a) => a.label),
    ['发动', '不发动'],
  )
  assert.match(choices(g)[0].ability!.text, /【自】.*【ターン１】/)
  act(g, 0, g.version, 1)
  assert.equal(g.players[0].entry!.used, undefined)
  assert.equal(g.players[1].members.filter(Boolean).length, 2)
})

test('VA move shows an empty entry before revealing its replacement', () => {
  const g = setup(),
    p = g.players[g.actor],
    frames: { kind: string; entry?: number; moved: boolean }[] = []
  p.entry = b(12)
  const key = p.entry!.key
  p.deck.push(b(12))
  const index = choices(g).findIndex((a) => a.kind === 'move')
  assert.ok(index >= 0)
  act(g, g.actor, g.version, index, (kind, target, state) => {
    const u = (state ?? g).players[p.seat]
    frames.push({
      kind,
      entry: u.entry?.key,
      moved: u.members.some((c) => c?.key === key),
    })
  })
  const i = frames.findIndex((f) => f.kind === 'reveal')
  assert.equal(frames[0].kind, 'move')
  assert.ok(i > 0)
  assert.equal(frames[i - 1].entry, undefined)
  assert.ok(frames[i - 1].moved)
  assert.ok(frames[i].entry != null)
})
test('B077 publicly returns both sides one card per hand animation', () => {
  const g = setup(),
    p = g.players[0],
    frames: number[] = []
  p.retire.push(b(12))
  p.deck.push(b(77))
  choose(g, 'move')
  act(g, 0, g.version, 0, (kind, target, state = g) => {
    if (kind === 'gain') {
      assert.ok(
        target &&
          typeof target === 'object' &&
          'seat' in target &&
          typeof target.seat === 'number' &&
          'id' in target,
      )
      const last = state.players[target.seat].hand.at(-1)!
      assert.equal(target.id, last.id)
      frames.push(target.seat)
    }
  })
  assert.deepEqual(frames, [0, 0, 0, 1, 1])
})
test('B021 effect draw does not expose a private card in the gain frame', () => {
  const g = setup(),
    frames: unknown[] = []
  g.players[0].deck.push(b(21))
  choose(g, 'move')
  act(g, 0, g.version, 0, (kind, target, state = g) => {
    if (kind === 'gain') {
      assert.equal(typeof view(state, 1, true).players[0].hand, 'number')
      frames.push(target)
    }
  })
  assert.deepEqual(frames, [{ seat: 0 }])
})
test('B035 offers a single legal member and restores the same field choice', () => {
  const g = setup(),
    p = g.players[0],
    d = g.players[1]
  d.members = [b(12), null, null]
  p.deck.push(b(35))
  choose(g, 'move')
  act(g, 0, g.version, 0)
  const saved = JSON.parse(JSON.stringify(g))
  const list = view(saved, 0).actions
  assert.equal(list.length, 1)
  assert.equal(list[0].candidate!.field, true)
  assert.equal(list[0].candidate!.zone, 'members')
  assert.equal(list[0].candidate!.key, d.members[0]!.key)
  assert.equal(view(saved, 1).actions.length, 0)
  act(saved, 0, saved.version, 0)
  assert.ok(saved.players[1].members[0].rest)
})
test('saved candidates resolve source by instance and leave covered energy anonymous', () => {
  const g = setup(),
    [p, d] = g.players
  p.entry!.souls = [b(12)]
  const cards = [
    p.entry,
    d.members[0],
    p.waiting[0],
    d.retire[0],
    p.rebirth[0],
    p.hand[0],
    p.deck[0],
    p.entry!.souls[0],
  ]
  const candidates = [...cards.map((c) => ({ key: c!.key, id: c!.id })), { hidden: true }]
  g.pending = {
    base: structuredClone(g),
    a: { kind: 'move' },
    keys: [],
    answers: [],
    labels: candidates.map(() => '选择'),
    candidates,
    title: '选择',
  }
  const actions = view(JSON.parse(JSON.stringify(g)), 0).actions
  assert.deepEqual(
    actions.map((a) => a.candidate!.zone),
    ['entry', 'members', 'waiting', 'retire', 'rebirth', 'hand', 'deck', 'souls', 'energy'],
  )
  assert.deepEqual(actions.at(-1)!.candidate, { hidden: true, zone: 'energy' })
})
test('continuous indicators follow zone, level, waiting count and first attack', () => {
  const g = setup(),
    p = g.players[0]
  p.entry = b(22)
  p.members = [b(58), b(90), null]
  p.rebirth = [b(96), b(99)]
  const active = () => view(g, 0).players[0].continuous
  assert.deepEqual(active().sort(), [p.entry!.key, p.members[1]!.key, p.rebirth[0].key].sort())
  p.waiting.push(b(12), b(12), b(12))
  g.fight = 1
  assert.ok(active().includes(p.members[0]!.key))
  assert.ok(active().includes(p.rebirth[1].key))
  p.retire = []
  p.members[1]!.mask = [1, 1, 1]
  g.fight = 2
  assert.deepEqual(active().sort(), [p.members[0]!.key, p.rebirth[0].key].sort())
})
test('placement answers keep legal member slots across reload', () => {
  const g = setup()
  g.pending = {
    base: structuredClone(g),
    a: { kind: 'move' },
    keys: [],
    answers: [],
    labels: ['成员 1', '成员 3'],
    title: '放置 测试',
    candidates: [null, null],
  }
  assert.deepEqual(
    view(JSON.parse(JSON.stringify(g)), 0).actions.map((a) => a.slot),
    [0, 2],
  )
})

test('VA main phase exposes activation and restores a pending selection', () => {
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
  const g = start()
  g.va = true
  const p = g.players[g.actor]
  g.phase = 'main'
  p.entry!.id = 'KGND/001T-011[VA]'
  p.energy.push(...p.deck.splice(-2))
  pick(g, 'skill')
  assert.equal(p.entry!.key, g.players[g.actor].entry!.key)
  assert.equal(g.players[g.actor].entry!.plus, 2)
  const u = g.players[g.actor]
  u.entry!.id = 'KGND/001B-037[VA]'
  u.energy.push(...u.deck.splice(-4))
  u.hand.push(...u.deck.splice(-2).map((c) => ({ ...c, type: 'Character' })))
  pick(g, 'skill')
  assert.ok(g.pending)
  const copy = JSON.parse(JSON.stringify(g))
  step(copy)
  step(g)
  assert.deepEqual(JSON.parse(JSON.stringify(g)), copy)
})

test('optional VA targets skip without payment or activation, old pending answers retain order', () => {
  for (const legacy of [false, true]) {
    const g = setup()
    if (legacy) delete g.directChoices
    const p = g.players[0]
    const before = p.energy.length
    p.deck.push(b(34))
    choose(g, 'move')
    const saved: Game = JSON.parse(JSON.stringify(g))
    if (legacy) assert.deepEqual(saved.pending?.labels, ['发动', '不发动'])
    else {
      assert.equal(saved.pending?.labels.at(-1), '跳过')
      assert.equal(saved.pending?.candidates?.length, 3)
      assert.equal(view(saved, 1).actions.length, 0)
    }
    const frames: string[] = []
    act(saved, 0, saved.version, saved.pending!.labels.length - 1, (k) => frames.push(k))
    assert.equal(frames.includes('activate'), false)
    assert.equal(saved.players[0].energy.length, before)
    assert.equal(saved.players[0].members.filter(Boolean).length, 3)
    assert.ok(!saved.pending)
  }
})

test('Q235 B059 offers recovery independently of placement and spends its use only on acceptance', () => {
  for (const first of ['unavailable', 'skip', 'skipBoth', 'equalRetire']) {
    const g = setup()
    const [p, d] = g.players
    d.entry = b(59)
    const member = d.members[0]!
    if (first !== 'equalRetire') p.retire.pop()
    if (first === 'unavailable') d.hand = [b(96)]
    p.deck.push(b(20))
    choose(g, 'move')
    choose(g, 'answer') // B020
    assert.equal(choices(g)[0].candidate?.key, member.key)
    choose(g, 'answer')
    const pass = () => act(g, g.actor, g.version, choices(g).length - 1)
    if (first !== 'unavailable') {
      assert.equal(g.actor, 1)
      assert.ok(g.players[1].hand.some((x) => x.key === choices(g)[0].candidate?.key))
      pass()
    }
    if (first !== 'equalRetire') {
      assert.equal(g.actor, 1)
      assert.equal(choices(g)[0].candidate?.key, member.key)
      assert.equal(g.players[1].entry!.used, undefined)
      if (first === 'skipBoth') pass()
      else finish(g)
    }
    const accepted = first === 'unavailable' || first === 'skip'
    assert.ok(!g.pending)
    assert.equal(g.players[1].entry!.used, accepted ? g.turn : undefined)
    assert.equal(
      g.players[1].hand.some((x) => x.key === member.key),
      accepted,
    )
    assert.equal(
      g.players[1].waiting.some((x) => x.key === member.key),
      !accepted,
    )
  }
})

test('B065 offers the second removal only after the first movement succeeds', () => {
  for (const first of ['missing', 'declined', 'moved']) {
    const g = setup()
    const [p, d] = g.players
    const target = d.members[0]!
    target.rest = first !== 'missing'
    p.deck.push(b(65))
    choose(g, 'move')
    if (first !== 'missing') {
      assert.equal(choices(g)[0].candidate?.key, target.key)
      act(g, g.actor, g.version, first === 'declined' ? 1 : 0)
    }
    assert.equal(!!g.pending, first === 'moved')
    assert.equal(
      g.players[1].waiting.some((c) => c.key === target.key),
      first === 'moved',
    )
    finish(g)
    assert.equal(g.players[0].members.filter(Boolean).length, first === 'moved' ? 2 : 3)
  }
})

test('T017 excludes a Rebirth entry and resolves distinct member choices together', () => {
  const g = setup(),
    [p, d] = g.players
  p.retire.length = 2
  d.entry = b(96)
  d.members[1]!.rest = true
  const keys = d.members.slice(0, 2).map((x) => x!.key)
  p.deck.push(card(entities.find((x) => x.entityNumber === 'KGND/001T-017')))
  choose(g, 'move')
  choose(g, 'answer')
  const actions = choices(g)
  assert.equal(actions.length, 2)
  assert.ok(actions.every((a) => a.batch === 2 && a.candidate?.type === 'Character'))
  assert.equal(actions[1].candidate?.rest, true)
  const clone = JSON.parse(JSON.stringify(g))
  for (const invalid of [[0], [0, 0], [0, 2]])
    assert.throws(() => act(g, 0, g.version, 0, undefined, undefined, invalid))
  for (const game of [g, clone]) {
    act(game, 0, game.version, 1, undefined, undefined, [1, 0])
    assert.ok(keys.every((k) => game.players[1].waiting.some((x: Piece) => x.key === k)))
  }
  assert.equal(JSON.stringify(g), JSON.stringify(clone))
})
test('B043 effect energy uses the specified ready keys once across restore', () => {
  const g = setup()
  g.phase = 'attack'
  g.players[0].members[0] = b(43)
  choose(g, 'attack')
  if (choices(g)[0].ability) choose(g, 'answer')
  assert.equal(choices(g)[0].cost, 3)
  const keys = g.players[0].energy.slice(-3).map((x) => x.key)
  assert.throws(() => act(g, 0, g.version, 0, undefined, [keys[0], keys[0], keys[2]]))
  act(g, 0, g.version, 0, undefined, keys)
  const restored: Game = JSON.parse(JSON.stringify(g))
  finish(restored)
  assert.deepEqual(
    restored.players[0].energy.filter((x) => x.rest && keys.includes(x.key)).map((x) => x.key),
    keys,
  )
})
test('B002 without level or Re combo never appears alongside the attack trigger', () => {
  for (const missing of ['level', 'combo']) {
    const g = setup(),
      p = g.players[0]
    g.phase = 'attack'
    p.members[0] = b(2)
    p.entry = b(81)
    if (missing === 'level') p.retire = []
    else p.rebirth = []
    choose(g, 'attack')
    assert.notEqual(g.pending?.title, '选择先结算的能力')
    assert.notEqual(g.pending?.ability?.id, p.members[0].id)
  }
})

test('standby target can return to its own queue across restore without applying the choice', () => {
  const g = setup()
  g.standbyQueue = true
  g.players[0].deck.push(b(35))
  choose(g, 'move')
  const queue = choices(g)
  assert.ok(queue[0].standby)
  choose(g, 'answer')
  const saved: Game = JSON.parse(JSON.stringify(g))
  const v = saved.version
  assert.ok(choices(saved)[0].origin)
  assert.deepEqual(view(saved, 1).actions, [])
  choose(saved, 'back')
  assert.equal(saved.version, v + 1)
  assert.deepEqual(choices(saved), queue)
  assert.throws(() => act(saved, 0, v, 0))
  choose(saved, 'answer')
  choose(saved, 'answer')
  assert.ok(saved.players[1].members[0]!.rest)
})
test('VA 047 groups granted hand blockers alongside normal blockers', () => {
  const g = setup()
  const d = g.players[1]
  d.entry = b(47)
  d.waiting = Array.from({ length: 5 }, () => b(12))
  d.hand = [b(27), b(12)]
  g.phase = 'attack'
  choose(g, 'attack')
  const actions = choices(g)
  assert.equal(actions[0].candidate?.native, true)
  assert.equal(actions[1].candidate?.native, false)
  assert.equal(actions[1].candidate?.grantedBy?.id, d.entry.id)
  assert.match(g.pending!.title, /DEF.*VS.*ATK.*阻挡/)
})
