import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { act, bot, choices, createGame, type Game, type Piece, type Side, type Action } from '../src/game.ts'
import { djBook, djRules, djEvents } from '../src/dj-catalog.ts'
import { djPrograms } from '../src/dj-effects.ts'
import { definition } from '../src/effect-templates.ts'
import { extras, resolve, refresh } from '../src/va.ts'
import { supportsEffects, type Print } from '../src/va-catalog.ts'
const prints: Print[] = JSON.parse(readFileSync(new URL('../data/dj/cards.json', import.meta.url), 'utf8'))
const main = prints.filter((x) => x.type !== 'Partner')
const entities = [...new Map(main.map((x) => [x.entityNumber, x])).values()]
let serial = 0
function card(id = '002B-004'): Piece {
  const x = prints.find((x) => x.cardNumber === 'DJ/' + id || x.name === id)!
  assert.ok(x, id)
  return {
    key: ++serial,
    id: x.cardNumber,
    name: x.name,
    type: x.type,
    attack: x.attack ?? 0,
    defense: x.defense ?? 0,
    cost: x.cost ?? 0,
  }
}
const cards = (n: number, id?: string) => Array.from({ length: n }, () => card(id))
function setup() {
  const side = (seat: number): Side => ({
    seat,
    entry: card(),
    members: [card(), card(), null],
    deck: cards(15),
    energy: cards(6),
    hand: [],
    waiting: [],
    retire: cards(4),
    rebirth: [],
    damage: 0,
  })
  const g: Game = {
    va: true,
    directChoices: true,
    players: [side(0), side(1)],
    actor: 0,
    turn: 2,
    phase: 'main',
    version: 0,
    seed: 2,
    events: [],
    result: null,
  }
  const p = () => g.players[0],
    d = () => g.players[1]
  function send(a: Action) {
    resolve(
      g,
      a,
      p()
        .energy.filter((x) => !x.rest)
        .slice(0, a.cost ?? 0),
      undefined,
      {
        top: (_, u) => u.deck.pop()!,
        shuffle: () => {},
        lose: () => {
          throw Error('unexpected loss')
        },
      },
    )
    Object.assign(g, JSON.parse(JSON.stringify(g)))
  }
  const finish = (choose: (pending: NonNullable<Game['pending']>) => number = () => 0) => {
    for (let i = 0; g.pending && i < 60; i++) {
      const index = choose(g.pending)
      assert.ok(index >= 0 && index < g.pending.labels.length, JSON.stringify(g.pending.labels))
      send({ kind: 'answer', index })
    }
    assert.ok(!g.pending)
  }
  const refill = (x: Piece) => {
    p().deck.push(x)
    send({ kind: 'move', slot: 2 })
  }
  return { g, p, d, send, finish, refill }
}
test('DJ complete print coverage, ability routing and fail-closed admission', () => {
  assert.equal(main.length, 575)
  assert.equal(entities.length, 284)
  assert.equal(djBook.size, 575)
  assert.ok(!supportsEffects({ type: 'Character', id: 'DJ/999B-001' }))
  for (const x of main) {
    const c = card(x.cardNumber.slice(3))
    assert.ok(supportsEffects(c))
    const b = djBook.get(c.id)!
    const rules = [...djRules.values()].filter((r) => r.key.startsWith('dj/' + x.entityNumber + '/'))
    assert.equal(
      rules.length + b.templates.length,
      x.effect.split('\n').filter((l) => l.startsWith('【')).length + Number(x.entityNumber === 'DJ/PR-0047'),
      c.id,
    )
    for (const k of b.templates) assert.ok(definition(k), k)
    for (const r of rules) {
      assert.ok(x.effect.includes(r.line), c.id)
      if (r.op && r.event !== 'aura') assert.ok(djPrograms.has(r.key))
    }
  }
})
test('D1 boost by energy groups even against an empty or protected field', () => {
  for (const n of [0, 1, 2, 3]) {
    const { p, d, send, finish } = setup()
    d().members = [null, null, null]
    for (let i = 0; i < n; i++) d().members[i] = card(i === 2 ? '001B-059' : '002B-004')
    if (n === 3) d().members[2]!.shield = 'all'
    const c = card('002B-015')
    p().hand = [c]
    send({ kind: 'play', card: c.key, slot: -1, cost: 2 })
    finish()
    assert.equal(p().entry?.attack, c.attack + 2)
    assert.equal(d().waiting.length, Math.min(n, 2))
  }
})
test('D2 normal group blocker preserves special block, discard from hand still triggers Q417', () => {
  const { p, d, send, finish, g } = setup()
  g.phase = 'attack'
  d().entry = card('002B-065')
  d().hand = [card('001B-073'), card('002B-074'), card('002B-068')]
  send({ kind: 'attack', slot: 0 })
  finish()
  assert.equal(d().entry?.blocks, undefined)
  assert.equal(d().hand.length, 2)
  send({ kind: 'attack', slot: 1 })
  finish()
  assert.equal(d().entry?.blocks, 1)
  assert.equal(d().energy.at(-1)?.id, 'DJ/002B-074')
  assert.equal(d().hand.length, 1)
  assert.equal(p().members[0]?.rest, true)
})
test('D3 explicitly pairs members in reverse slot order, restores each choice, permits zero', () => {
  for (const skip of [true, false]) {
    const { p, send, finish } = setup()
    p().entry = card('002B-087')
    const old = p().members.map((x) => x?.key)
    const h = cards(2)
    p().hand = h
    send({ kind: 'move', slot: 2 })
    let i = 0
    finish((q) => (q.title.includes('选择交换的成员') ? (skip ? q.labels.length - 1 : i++ === 0 ? 1 : 0) : 0))
    assert.deepEqual(
      p()
        .members.slice(0, 2)
        .map((x) => x?.key),
      skip ? old.slice(0, 2) : [h[1].key, h[0].key],
    )
    assert.equal(p().members[2]?.id, 'DJ/002B-087')
    assert.equal(p().hand.length, 2)
  }
})
test('Q143 Q320 double placement keeps last member and both arrival triggers', () => {
  const { g, p, send, finish } = setup()
  p().entry = card('001B-016')
  p().rebirth = [card('天上天下-LOCK ON')]
  p().waiting = cards(2, '001B-018')
  const last = p().waiting[1].key
  const a = extras(g, p())[0]
  assert.ok(a)
  send(a)
  finish()
  assert.equal(p().members[0]?.key, last)
  assert.equal(p().hand.length, 2)
  assert.equal(p().entry?.plus, 2)
  assert.equal(extras(g, p()).length, 0)
})
test('DJ Copy checks the original level and extra spark starts a fresh batch', () => {
  for (const active of [true, false]) {
    const { p, refill, finish } = setup()
    p().rebirth = [card('001B-097')]
    p().waiting = [card('003T-008')]
    if (!active) {
      p().members = [null, null, null]
      p().retire = []
    }
    refill(card('002B-099'))
    finish()
    assert.equal(p().hand.length, active ? 2 : 0)
    assert.equal(p().rebirth.length, 2)
  }
})
test('DJ/002B-085 first attack converts to partner attack with no partner payment', () => {
  const { p, d, g, send, finish } = setup()
  g.phase = 'attack'
  p().entry = card('002B-085')
  p().members = [card('002B-084'), card('002B-084'), null]
  p().retire = cards(4, '002B-084')
  p().rebirth = [card('幸運の愛し子')]
  const before = d().entry!.key
  send({ kind: 'attack', slot: 0 })
  finish()
  assert.equal(d().retire.at(-1)?.key, before)
  assert.ok(g.events.some((x) => x.text.includes('伙伴攻击')))
  assert.ok(p().energy.every((x) => !x.rest))
})
test('Q138 attack end exchanges only after opposing refill and spark', () => {
  const { p, d, g, send, finish } = setup()
  g.phase = 'attack'
  p().entry = card('002B-097')
  p().rebirth = [card('002B-102')]
  p().hand = [card()]
  d().entry!.defense = 1
  d().damage = 30
  d().deck.push(card('002B-051'))
  send({ kind: 'attack', slot: 0 })
  finish()
  assert.equal(p().entry?.id, 'DJ/002B-004')
  assert.equal(p().entry?.plus, 2)
  assert.equal(p().hand[0].id, 'DJ/002B-097')
  assert.equal(d().entry?.id, 'DJ/002B-051')
})
function prepare(p: Side, line: string) {
  const attr = line.match(/〔([^〕]+)〕/)?.[1]
  const id = attr
    ? main
        .find((x) => x.attributes?.includes(attr) && x.effect.includes('【のびしろ】（'))!
        .cardNumber.slice(3)
    : '002B-004'
  const combo = line.match(/【Reコンボ】《([^》]+)》/)?.[1]
  p.rebirth = [card(combo ?? '002B-102')]
  p.retire = cards(6, id)
  p.members = [card(id), card(id), null]
  p.hand = [...cards(3, id), card('002B-102')]
  p.waiting = [...cards(3, id), card('002B-102'), card('002B-046')]
  p.energy.push(...cards(3, prints.find((x) => x.type === 'Partner')!.cardNumber.slice(3)))
}
function conserved(g: Game) {
  return g.players
    .flatMap((p) => [
      p.entry,
      ...p.hand,
      ...p.members,
      ...p.energy,
      ...p.deck,
      ...p.waiting,
      ...p.retire,
      ...p.rebirth,
    ])
    .filter((x) => !!x)
    .map((x) => x!.key)
    .sort((a, b) => a - b)
}
test('every DJ spark resolves and every manual ability is reachable with legal costs', () => {
  let skills = 0,
    sparks = 0
  for (const row of entities) {
    for (const line of row.effect.split('\n')) {
      if (!/^【(スパーク|起)】/.test(line)) continue
      const { p, g, finish, send, refill } = setup()
      const c = card(row.cardNumber.slice(3))
      prepare(p(), line)
      let before: number[]
      if (line.startsWith('【スパーク】')) {
        sparks++
        before = conserved(g)
          .concat(c.key)
          .sort((a, b) => a - b)
        refill(c)
      } else {
        skills++
        const head = line.split('：')[0]
        if (head.includes('【メンバー】')) p().members[0] = c
        else if (head.includes('【エントリー】')) p().entry = c
        else if (head.includes('【手札】')) p().hand.push(c)
        else if (head.includes('【控え室】')) p().waiting.push(c)
        else p().rebirth.push(c)
        const action = choices(g).find((a) => a.kind === 'skill' && a.source === c.key)
        assert.ok(action, c.id + line)
        before = conserved(g)
        send(action)
      }
      finish()
      assert.deepEqual(conserved(g), before, c.id)
      assert.ok(
        g.events.some((x) => x.text === '发动 · ' + c.name),
        c.id + line,
      )
    }
  }
  assert.equal(skills, 37)
  assert.equal(sparks, 119)
})
test('DJ and VA decks can finish deterministic games through public actions and survive JSON replay', () => {
  const pool: Print[] = JSON.parse(readFileSync(new URL('../data/va/cards.json', import.meta.url), 'utf8'))
  const deck = (list: Print[], seed: number) => {
    const chars = list.filter((x) => x.type === 'Character')
    const rebirth = list.filter((x) => x.type === 'Rebirth')
    return [
      chars.find((x) => x.cost <= 2)!,
      ...Array.from({ length: 41 }, (_, i) => chars[(seed * 41 + i) % chars.length]),
      ...Array.from({ length: 8 }, (_, i) => rebirth[(seed * 8 + i) % rebirth.length]),
      ...list.filter((x) => x.type === 'Partner').slice(0, 3),
    ].map((x) => ({ ...x, id: x.cardNumber }))
  }
  for (let i = 0; i < 10; i++) {
    const g = createGame([deck(prints, i), deck(i % 2 ? pool : prints, i + 1)], i + 1)
    assert.equal(g.va, true)
    for (let step = 0; !g.result && step < 800; step++) {
      act(g, g.actor, g.version, bot(g))
      if (g.pending) Object.assign(g, JSON.parse(JSON.stringify(g)))
    }
    assert.ok(g.result, 'seed ' + i)
  }
})
test('all DJ automatic abilities enter their printed event windows', () => {
  let count = 0
  for (const row of entities) {
    for (const line of row.effect.split('\n').filter((l) => l.startsWith('【自】'))) {
      const c = card(row.cardNumber.slice(3))
      const events = [
        'fromHand',
        'support',
        'attack',
        'main',
        'battle',
        'end',
        'defeat',
        'allyLost',
        'newEntry',
        'otherMember',
        'member',
        'frontMember',
        'waitingMember',
        'handMember',
        'attackEnd',
        'set',
        'returned',
        'discarded',
      ]
      const event =
        events.find((ev) => djEvents(c, ev).some((r) => r.line === line)) ??
        djBook
          .get(c.id)!
          .templates.map((k) => definition(k)!.event)
          .find((x) => x === 'support' || x === 'block')
      assert.ok(event, c.id)
      const { g, p, d, send, finish, refill } = setup()
      prepare(p(), line)
      p().entry = structuredClone(p().members[0])
      p().entry!.key = ++serial
      const attack = () => {
        g.phase = 'attack'
        send({ kind: 'attack', slot: 0 })
      }
      switch (event) {
        case 'fromHand':
        case 'otherMember':
        case 'member':
        case 'handMember':
          p().hand.push(c)
          send({
            kind: 'play',
            card: c.key,
            slot: event === 'fromHand' ? -1 : 2,
          })
          break
        case 'main':
          p().members[0] = c
          send({ kind: 'charge' })
          break
        case 'end':
          p().members[0] = c
          send({ kind: 'end' })
          break
        case 'battle':
          if (line.includes('【メンバー】')) p().members[0] = c
          else p().entry = c
          send({ kind: 'battle' })
          break
        case 'defeat':
        case 'attack':
        case 'attackEnd':
          p().entry = c
          if (event === 'defeat') d().damage = 30
          attack()
          break
        case 'support':
          p().members[0] = c
          attack()
          break
        case 'block':
          d().entry = card(c.id.slice(3))
          d().hand = [c]
          attack()
          break
        case 'frontMember':
          p().entry = c
          send({ kind: 'move', slot: 2 })
          break
        case 'set':
          p().hand.push(c)
          send({ kind: 'set', card: c.key })
          break
        case 'waitingMember':
          p().waiting = [c]
          refill(card('PR-0049'))
          break
        case 'returned':
          p().members[0] = c
          refill(card('001B-095'))
          break
        case 'discarded':
          p().members[0] = card('002B-019')
          p().hand = [c]
          send(extras(g, p()).find((a) => a.source === p().members[0]?.key)!)
          break
        case 'allyLost':
        case 'newEntry':
          p().members[0] = c
          send({
            kind: 'play',
            card: p().hand[0].key,
            slot: event === 'allyLost' ? 1 : -1,
          })
          break
        default:
          assert.fail(c.id)
      }
      finish()
      assert.ok(
        g.events.some((x) => x.text === '发动 · ' + c.name),
        c.id + ' ' + event,
      )
      count++
    }
  }
  assert.equal(count, 84)
})
test('all continuous sources can be recomputed without stacking', () => {
  let count = 0
  for (const row of entities) {
    for (const line of row.effect.split('\n').filter((l) => l.startsWith('【永】'))) {
      const { p, g } = setup(),
        c = card(row.cardNumber.slice(3))
      prepare(p(), line)
      if (line.includes('【メンバー】')) p().members[0] = c
      else if (line.includes('【エントリー】')) p().entry = c
      else if (line.includes('【控え室】')) p().waiting.push(c)
      else p().rebirth.push(c)
      g.fight = 1
      c.attacks = 1
      refresh(g)
      const before = structuredClone(p().entry)
      refresh(g)
      assert.deepEqual(p().entry, before, c.id)
      count++
    }
  }
  assert.equal(count, 55)
})
test('named combo and printed group are independent of total level', () => {
  const { p, g } = setup()
  p().entry = card('002B-001')
  p().rebirth = [card('Happy◎スカイハイ')]
  const rule = djEvents(p().entry, 'skill')[0]
  p().rebirth = [card(rule.combo!)]
  assert.ok(extras(g, p()).length)
  p().retire = cards(4, '002B-020')
  assert.equal(extras(g, p()).length, 0)
  p().retire = cards(4)
  p().rebirth = [card('002B-102')]
  assert.equal(extras(g, p()).length, 0)
})
test('DJ/002B-012 prevents opposing entry skills only while at level seven', () => {
  const { g, p, d } = setup()
  p().entry = card('001B-041')
  d().members[0] = card('002B-012')
  assert.equal(extras(g, p()).length, 1)
  d().retire.push(card())
  assert.equal(extras(g, p()).length, 0)
  d().members[0] = null
  assert.equal(extras(g, p()).length, 1)
})
test('all printed blocker, cancel and growth keywords gate actual responses', () => {
  let n = 0
  for (const row of entities) {
    const keyword = row.effect.split('\n').find((l) => /^【(ブロッカー|キャンセル|のびしろ)】/.test(l))
    if (!keyword) continue
    n++
    const c = card(row.cardNumber.slice(3))
    const { p, d, g, send, finish, refill } = setup()
    if (keyword.startsWith('【のびしろ】')) {
      p().entry = card('001B-019')
      p().retire = [c]
      send(extras(g, p())[0])
      finish()
      assert.equal(p().entry?.key, c.key)
    } else if (keyword.startsWith('【ブロッカー】')) {
      g.phase = 'attack'
      d().entry = card(row.cardNumber.slice(3))
      d().hand = [c]
      send({ kind: 'attack', slot: 0 })
      assert.equal(g.pending?.response, '阻挡', c.id)
      finish()
      assert.equal(d().hand.length, 0)
    } else {
      d().hand = [c]
      refill(card('002B-046'))
      finish()
      assert.equal(d().hand.length, 0, c.id)
      assert.equal(p().entry?.plus, 0)
    }
  }
  assert.equal(n, 46)
})
test('a character-only cancel cannot stop a Re spark and off-group blockers are unavailable', () => {
  const { d, p, refill, finish, send, g } = setup()
  d().hand = [card('001B-029'), card('001B-073')]
  refill(card('002B-100'))
  finish()
  assert.equal(p().retire.length, 3)
  g.phase = 'attack'
  send({ kind: 'attack', slot: 0 })
  finish()
  assert.equal(d().hand.length, 2)
})
test('Q154 and Q206 named and generic Re are distinct, both are set before resolving triggers', () => {
  const { p, d, refill, finish } = setup()
  d().retire = []
  p().retire = cards(4, '002B-052')
  p().waiting = [card('あの出会いはヒツゼン'), card('001B-096')]
  const c = card('002B-049')
  refill(c)
  let ordered = false
  finish((q) => {
    if (q.title !== '选择先结算的能力') return 0
    ordered = true
    assert.equal(p().rebirth.length, 2)
    return q.labels.length - 1
  })
  assert.ok(ordered)
  assert.equal(p().rebirth.length, 2)
  assert.equal(new Set(p().rebirth.map((x) => x.key)).size, 2)
  assert.ok(p().entry!.attack >= c.attack + 5)
})
test('DJ/002B-081 protection expires on returning at end, DJ/002B-091 draws on that move', () => {
  const { p, send, finish } = setup()
  p().retire = cards(4, '002B-084')
  p().members[0] = card('002B-091')
  const c = card('002B-081')
  p().hand = [c]
  send({ kind: 'play', slot: -1, card: c.key })
  finish()
  assert.equal(p().members[0]?.shield, 'all')
  send({ kind: 'end' })
  finish()
  assert.equal(p().members[0], null)
  assert.equal(p().hand.length, 2)
  assert.equal(p().hand[0].shield, undefined)
})

test('DJ/002B-090 enters standby only with two ready energy', () => {
  for (const available of [1, 2]) {
    const { g, p, send } = setup()
    const supporter = card('002B-090')
    prepare(p(), djEvents(supporter, 'support')[0].line)
    p().members[0] = supporter
    p().energy.forEach((x, i) => {
      x.rest = i >= available
    })
    g.phase = 'attack'
    g.standbyQueue = true
    send({ kind: 'attack', slot: 0 })
    assert.equal(g.pending?.standby?.some((x) => x.id === supporter.id) ?? false, available === 2)
  }
})
