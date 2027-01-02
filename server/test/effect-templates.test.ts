import { readFileSync } from 'node:fs'
import { db, id } from '../src/va-catalog.ts'
import { vaSparks } from '../src/va-effects.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Action, Game, Piece, Side } from '../src/game.ts'
import { extras, resolve, refresh, continuousKeys } from '../src/va.ts'
import type { Binding, Template } from '../src/effect-templates.ts'

// Inject synthetic bindings only into the test adapter. No commercial print is opted in.
function fixture() {
  let serial = 0
  const book = new Map<string, Binding>()
  function card(templates: Template[] = [], type = 'Character', attrs: Partial<Binding> = {}): Piece {
    const key = ++serial,
      id = 'fixture-' + key
    book.set(id, { templates, printed: { attack: 2, defense: 50 }, ...attrs })
    return { id, key, name: id, type, cost: 1, attack: 2, defense: 50 }
  }
  const re = (...templates: Template[]) => card(templates, 'Rebirth')
  const cards = (n: number) => Array.from({ length: n }, () => card())
  function side(seat: number): Side {
    return {
      seat,
      entry: card(),
      members: [card(), card(), null],
      deck: cards(15),
      energy: cards(5),
      hand: cards(2),
      waiting: [card(), re()],
      retire: cards(4),
      rebirth: [],
      damage: 0,
    }
  }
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
  const frames: string[] = []
  const p = () => g.players[0],
    d = () => g.players[1]
  function send(a: Action) {
    resolve(
      g,
      a,
      p().energy.slice(0, a.cost ?? 0),
      (kind) => frames.push(kind),
      {
        top: (_, u) => u.deck.pop()!,
        shuffle: () => {},
        lose: () => {
          throw Error('unexpected loss')
        },
      },
      book,
    )
    Object.assign(g, JSON.parse(JSON.stringify(g)))
  }
  function answer(index = 0) {
    assert.ok(g.pending && index >= 0 && index < g.pending.labels.length)
    send({ kind: 'answer', index })
  }
  function finish() {
    for (let n = 0; g.pending && n < 32; n++) answer()
    assert.ok(!g.pending)
  }
  function refill(x: Piece) {
    p().deck.push(x)
    send({ kind: 'move', slot: 2 })
  }
  function attack(pa = false) {
    g.phase = 'attack'
    send({ kind: pa ? 'pa' : 'attack', slot: 0 })
  }
  function skill() {
    const a = extras(g, p(), book)[0]
    assert.ok(a?.ability?.optional)
    send(a)
    finish()
  }
  return { card, re, book, g, p, d, frames, send, answer, finish, refill, attack, skill }
}

test('T18 optional return skips without activation, while Rebirth still sets', () => {
  for (const skip of [true, false]) {
    const { refill, re, p, answer, g, frames } = fixture()
    const key = p().members[1]!.key
    refill(re('bounce'))
    assert.equal(g.pending?.labels.at(-1), '跳过')
    assert.equal(g.pending?.ability, null)
    answer(skip ? 3 : 1)
    assert.equal(
      p().hand.some((x) => x.key === key),
      !skip,
    )
    assert.equal(frames.includes('activate'), !skip)
    assert.equal(p().rebirth.length, 1)
  }
})

test('T19 offers confirmation even with no exhausted partners and consumes one use per source', () => {
  for (const count of [0, 2]) {
    const { p, re, card, g, book, skill } = fixture()
    p().rebirth.push(re('partners'), re('partners'))
    p().energy[0].rest = true
    for (let i = 0; i < count; i++) p().energy.push({ ...card([], 'Partner'), rest: true })
    assert.equal(extras(g, p()).length, 0)
    skill()
    assert.equal(p().energy[0].rest, true)
    assert.ok(
      p()
        .energy.filter((x) => x.type === 'Partner')
        .every((x) => !x.rest),
    )
    assert.equal(extras(g, p(), book).length, 1)
    skill()
    assert.equal(extras(g, p(), book).length, 0)
  }
})

test('T42 both levels: only the next attack, including PA, resets a member after support', () => {
  for (const level of ['readyFour', 'readyFive'] as const) {
    const { refill, card, g, p, attack, finish, answer } = fixture()
    refill(card([level]))
    finish()
    assert.equal(p().entry!.readyOnAttack, 1)
    p().retire = []
    attack(level === 'readyFive')
    assert.equal(g.pending?.candidates?.length, 3)
    assert.equal(p().members[0]!.rest, true)
    answer(0)
    finish()
    assert.equal(p().members[0]!.rest, false)
    assert.equal(p().entry!.readyOnAttack, undefined)
    attack()
    assert.equal(p().members[0]!.rest, true)
  }
})
test('T42 expired or removed sources do not retain the delayed effect', () => {
  for (const move of [true, false]) {
    const { refill, card, p, finish, send } = fixture()
    refill(card(['readyFour']))
    finish()
    if (move) {
      p().members[1] = null
      send({ kind: 'move', slot: 1 })
    } else send({ kind: 'end' })
    finish()
    assert.equal((move ? p().members[1] : p().entry)?.readyOnAttack, undefined)
  }
})
test('T22 T30 copied spark checks level, sets once, and repeats without recursive expansion', () => {
  for (const valid of [true, false]) {
    const { refill, re, p, card, finish } = fixture()
    p().rebirth.push(re('extra'))
    p().waiting = [card(['drawLevel'])]
    if (!valid) {
      p().members = [null, null, null]
      p().retire = []
    }
    refill(re('copy'))
    finish()
    assert.equal(p().rebirth.length, 2)
    assert.equal(p().hand.length, valid ? 4 : 2)
  }
})
test('T30 T48 T68 cancel first instance only, then charge after cancel resolution', () => {
  for (const growth of [true, false]) {
    const { refill, card, re, p, d, finish } = fixture()
    p().rebirth.push(re('extra'), re('extra'))
    d().entry = card([], 'Character', { growth })
    d().hand = [card(['growthCancel', 'cancelEnergy'], 'Character', { cancel: 'characterSpark' })]
    refill(card(['drawTwo']))
    finish()
    assert.equal(p().hand.length, growth ? 6 : 8)
    assert.equal(d().energy.length, growth ? 6 : 5)
    if (growth) assert.equal(d().energy.at(-1)!.rest, true)
  }
})
test('T23 T44 T69 pay before refill and apply next-entry or current bonus', () => {
  for (const key of ['nextEntry', 'bottom', 'entryBoost'] as const) {
    const { p, card, re, skill } = fixture()
    const old = p().entry!.key
    if (key === 'bottom') p().members[0] = card([key])
    else p().rebirth = [re(key)]
    skill()
    assert.equal(p().energy.filter((x) => x.rest).length, key === 'bottom' ? 4 : key === 'entryBoost' ? 1 : 0)
    assert.equal(p().entry!.attack, key === 'bottom' ? 2 : key === 'entryBoost' ? 4 : 3)
    if (key === 'bottom') assert.equal(p().deck[0].key, old)
    if (key === 'nextEntry') assert.equal(p().next, 0)
  }
})
test('T32 T37 T63 continuous sources track personal attacks and level without accumulating', () => {
  const { p, g, book, card, re } = fixture()
  p().entry = card(['firstAttack'])
  p().members[0] = card(['memberDefense'])
  p().rebirth = [re('boost')]
  g.fight = 2
  p().entry!.attacks = 1
  refresh(g, book)
  refresh(g, book)
  assert.equal(p().entry!.attack, 7)
  assert.equal(p().entry!.defense, 51)
  assert.equal(continuousKeys(g, p(), book).length, 3)
  p().entry!.attacks = 2
  p().retire = []
  refresh(g, book)
  assert.equal(p().entry!.attack, 3)
  assert.equal(p().entry!.defense, 50)
})
test('T40 T49 hand entry triggers use the correct zone and can skip an empty slot', () => {
  for (const key of ['handBoost', 'toEmpty'] as const) {
    const { p, card, send, finish } = fixture()
    const c = card([key])
    p().hand = [c]
    send({ kind: 'play', card: c.key, slot: -1 })
    finish()
    if (key === 'handBoost') assert.equal(p().entry!.attack, 5)
    else assert.equal(p().members[2]!.key, c.key)
  }
})
test('T45 T56 T57 T60 T70 block triggers precede damage and require the growth keyword', () => {
  for (const growth of [false, true]) {
    const { d, card, attack, finish } = fixture()
    d().entry = card([], 'Character', { growth })
    d().retire.push(card())
    d().damage = 3
    d().hand = [card(['growthBlock', 'blockDefense', 'blockEnergy', 'clearDamage', 'setOnBlock'])]
    attack()
    finish()
    assert.equal(d().damage, growth ? 0 : 5)
    assert.equal(d().entry!.defense, growth ? 52 : 50)
    assert.equal(d().rebirth.length, growth ? 1 : 0)
    assert.equal(d().energy.length, growth ? 6 : 5)
  }
})
test('T52 T58 T67 T73 attack support costs and temporary attack bonuses', () => {
  for (const key of ['supportOne', 'bottomSupport', 'paySupport', 'bottomDraw'] as const) {
    const { p, d, card, attack, finish } = fixture()
    p().members[0] = card([key])
    attack()
    finish()
    assert.equal(d().damage, key === 'supportOne' ? 3 : key === 'bottomDraw' ? 2 : 4)
    assert.equal(p().entry!.attack, 2)
    if (key === 'paySupport') assert.equal(p().energy.filter((x) => x.rest).length, 2)
    if (key === 'bottomDraw') assert.equal(p().hand.length, 3)
  }
})
test('T31 T34 T39 T41 T43 T47 T50 T55 T59 T62 T65 T71 T72 spark compositions', () => {
  for (const key of [
    'defenseFour',
    'removeFour',
    'deploy',
    'chargeLevel',
    'attackTwo',
    'removeThree',
    'removeRest',
    'readyEnergy',
    'restEnemy',
    'revealThree',
    'revealFive',
    'exchange',
    'discardSet',
  ] as const) {
    const { p, d, refill, card, finish } = fixture()
    d().members[0]!.rest = key === 'removeRest'
    p().energy[0].rest = true
    const c = card([key]),
      hand = p().hand[0].key,
      top = p().deck.at(-1)!.key
    refill(c)
    finish()
    switch (key) {
      case 'defenseFour':
        assert.equal(p().entry!.defense, 54)
        break
      case 'attackTwo':
        assert.equal(p().entry!.attack, 4)
        break
      case 'removeFour':
      case 'removeThree':
      case 'removeRest':
        assert.equal(d().members[0], null)
        if (key === 'removeRest') assert.equal(p().entry!.defense, 51)
        break
      case 'deploy':
        assert.equal(p().members[0]!.key, hand)
        break
      case 'chargeLevel':
        assert.equal(p().energy.at(-1)!.key, top)
        assert.equal(p().energy.at(-1)!.rest, true)
        break
      case 'readyEnergy':
        assert.equal(p().energy[0].rest, false)
        break
      case 'restEnemy':
        assert.equal(d().members[0]!.rest, true)
        assert.equal(p().entry!.defense, 52)
        break
      case 'revealThree':
      case 'revealFive':
        assert.equal(p().members[0]!.key, top)
        break
      case 'exchange':
        assert.equal(p().hand.at(-1)!.key, c.key)
        break
      case 'discardSet':
        assert.equal(p().rebirth.length, 1)
        break
    }
  }
})

test('T42 canceled spark and missing targets do not defer to a later attack', () => {
  const { refill, card, p, d, finish, send, g } = fixture()
  d().hand = [card([], 'Character', { cancel: 'characterSpark' })]
  refill(card(['readyFour']))
  finish()
  assert.equal(p().entry!.readyOnAttack, undefined)
  p().entry!.readyOnAttack = 1
  p().members = [null, null, null]
  g.phase = 'attack'
  send({ kind: 'solo' })
  assert.equal(p().entry!.readyOnAttack, undefined)
  assert.equal(g.pending, undefined)
})

test('T55 concealed energy is offered by position and partners stay identifiable', () => {
  const { p, g, refill, card, answer } = fixture()
  const partner = card([], 'Partner')
  p().energy = [
    { ...card(), rest: true },
    { ...partner, rest: true },
  ]
  refill(card(['readyEnergy']))
  answer()
  assert.deepEqual(g.pending?.candidates?.[0], { hidden: true, energySide: 0, energySlot: 0, rest: true })
  assert.equal(g.pending?.candidates?.[1]?.rest, true)
  assert.equal(g.pending?.candidates?.[1]?.id, partner.id)
  answer(1)
  assert.equal(p().energy[0].rest, true)
  assert.equal(p().energy[1].rest, false)
})

test('T22 chooses only one ability on a character with multiple sparks', () => {
  const { p, refill, card, re, answer, finish, g } = fixture()
  p().waiting = [card(['drawTwo', 'drawLevel'])]
  refill(re('copy'))
  answer()
  assert.equal(g.pending?.labels.length, 2)
  answer(1)
  finish()
  assert.equal(p().hand.length, 3)
  assert.equal(p().rebirth.length, 1)
})

test('T71 declining a two-card cost does not pay either half', () => {
  const { p, refill, card, answer, g, frames } = fixture()
  refill(card(['exchange']))
  answer(g.pending!.labels.length - 1)
  assert.equal(p().members.filter(Boolean).length, 3)
  assert.equal(p().hand.length, 2)
  assert.equal(frames.includes('activate'), false)
})

test('battle start resets the active side only, regardless of the source owner', () => {
  const { p, d, card, send, finish } = fixture()
  d().entry = card(['readyAll'])
  p().members[0]!.rest = true
  p().members[1]!.rest = true
  d().members[0]!.rest = true
  send({ kind: 'battle' })
  finish()
  assert.ok(p().members.every((m) => !m?.rest))
  assert.equal(d().members[0]!.rest, true)
})

test('T15 T33 T53 draw two unconditionally or draw one only at level three', () => {
  for (const key of ['drawTwo', 'drawLevel'] as const) {
    for (const level of [2, 3]) {
      const { p, card, refill, finish } = fixture()
      p().members = [null, null, null]
      p().retire.length = level - 1
      refill(card([key]))
      finish()
      assert.equal(p().hand.length, 2 + (key === 'drawTwo' ? 2 : Number(level >= 3)))
    }
  }
})

test('T50 and T59 still apply the independent bonus with no legal enemy target', () => {
  for (const key of ['removeRest', 'restEnemy'] as const) {
    const { p, d, card, refill, finish } = fixture()
    if (key === 'restEnemy') d().members = [null, null, null]
    const before = structuredClone(d().members)
    refill(card([key]))
    finish()
    assert.deepEqual(d().members, before)
    assert.equal(p().entry!.attack, key === 'removeRest' ? 4 : 2)
    assert.equal(p().entry!.defense, key === 'removeRest' ? 51 : 52)
  }
})

test('removing a rested member gates +2/+1 only when the clause says if you do', () => {
  for (const key of ['removeRest', 'removeRestThenBuff'] as const) {
    for (const state of ['standing', 'protected', 'rested']) {
      const { p, d, card, refill, finish } = fixture()
      const target = d().members[0]!
      target.rest = state !== 'standing'
      if (state === 'protected') target.shield = 'all'
      refill(card([key]))
      finish()
      const removed = state === 'rested'
      const boosted = key === 'removeRest' || removed
      assert.equal(
        d().waiting.some((c) => c.key === target.key),
        removed,
      )
      assert.equal(p().entry!.attack, boosted ? 4 : 2)
      assert.equal(p().entry!.defense, boosted ? 51 : 50)
    }
  }
})

test('restricted removal filters before priority and respects the actual result', () => {
  for (const allowed of [true, false]) {
    const { card, g, d, p, book, refill, answer, finish } = fixture()
    const rule = { nameAny: ['水瀬 名雪'], attributeAny: ['音楽'], cost: { max: 2 } }
    const c = card(['removeRestThenBuff'], 'Character', { filters: { removeRestThenBuff: { target: rule } } })
    const member = (name: string, attribute: string) => ({
      ...card([], 'Character', { attributes: [attribute] }),
      name,
      rest: true,
    })
    const valid = member('初夏 水瀬 名雪 SP', allowed ? '音楽' : '音楽部')
    const priority = member('水瀬', '音楽')
    priority.id = 'KGND/001B-090[VA]'
    book.set(priority.id, { templates: [], attributes: ['音楽'], printed: { attack: 2, defense: 50 } })
    d().members = [priority, valid, member(valid.name, '音楽部')]
    refill(c)
    answer()
    if (allowed) {
      assert.deepEqual(
        g.pending?.candidates?.map((x) => x?.key),
        [valid.key],
      )
      finish()
    }
    assert.ok(!g.pending)
    assert.equal(
      d().waiting.some((x) => x.key === valid.key),
      allowed,
    )
    assert.equal(p().entry!.attack, allowed ? 4 : 2)
  }
})

test('a two-card cost checks separate names and traits before paying either part', () => {
  for (const canPay of [true, false]) {
    const { card, p, refill, g, answer, finish, frames } = fixture()
    const c = card(['exchange'], 'Character', {
      filters: { exchange: { memberCost: { nameAny: ['天使'] }, handCost: { attributeAny: ['音楽'] } } },
    })
    const m = { ...card(), name: '夏の天使' }
    p().members[0] = m
    const h = card([], 'Character', { attributes: [canPay ? '音楽' : '音楽部'] })
    p().hand.push(h)
    refill(c)
    if (canPay) {
      assert.deepEqual(
        g.pending?.candidates?.map((x) => x?.key),
        [m.key],
      )
      answer()
      assert.deepEqual(
        g.pending?.candidates?.map((x) => x?.key),
        [h.key],
      )
      finish()
    }
    assert.ok(!g.pending)
    assert.equal(frames.includes('activate'), canPay)
    for (const key of [m.key, h.key])
      assert.equal(
        p().waiting.some((x) => x.key === key),
        canPay,
      )
  }
})

test('copied effects read the original ability restrictions and candidate traits', () => {
  const { card, re, p, refill, finish } = fixture()
  const source = card(['deploy'], 'Character', {
    filters: { deploy: { target: { attributeAny: ['芸術'] } } },
  })
  const target = card([], 'Character', { attributes: ['芸術', '音楽'] })
  p().waiting = [source]
  p().hand = [card([], 'Character', { attributes: ['芸術部'] }), target]
  refill(re('copy'))
  finish()
  assert.ok(p().members.some((x) => x?.key === target.key))
})

test('M5: every VA print and its cross-title fixture resolve the same spark exactly once', () => {
  const examples = {
    drawOne: 'AG/001T-028',
    healOne: 'DJ/002B-100',
    selfTwo: 'DJ/002B-046',
    selfAttackThree: 'DJ/001B-047',
  }
  type Row = {
    id: string
    type: string
    parts: { kind: string; text: string }[]
    prints: Record<string, unknown>
  }
  const rows: Row[] = readFileSync(
    new URL('../../docs/features/effects/effect-map.jsonl', import.meta.url),
    'utf8',
  )
    .trim()
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.includes('KGND/') || Object.values(examples).some((code) => line.includes(code)),
    )
    .map((line) => JSON.parse(line))
  for (const key of Object.keys(vaSparks) as (keyof typeof vaSparks)[]) {
    const example = rows.find((r) => r.id === examples[key])!
    const spark = (r: Row) => r.parts.filter((p) => p.kind === '闪光').map((p) => p.text)
    assert.equal(spark(example).length, 1)
    const prints = vaSparks[key].flatMap((code) => {
      const ids = [...db.keys()].filter((k) => id({ id: k }) === code)
      assert.ok(ids.length, code)
      return ids
    })
    for (const print of [...prints, example.id]) {
      const row = rows.find((r) => Object.hasOwn(r.prints, print))!
      assert.deepEqual(spark(row), spark(example), print)
      const { card, book, refill, finish, p, frames } = fixture()
      const x = card([], row.type)
      x.id = print
      if (print === example.id)
        book.set(print, {
          templates: [key],
          printed: { attack: 2, defense: 50 },
        })
      refill(x)
      finish()
      assert.equal(frames.filter((f) => f === 'activate').length, 1, print)
      assert.equal(p().hand.length, key === 'drawOne' ? 3 : 2, print)
      assert.equal(p().retire.length, key === 'healOne' ? 3 : 4, print)
      if (key === 'healOne') assert.ok(p().rebirth.some((c) => c.key === x.key))
      else {
        assert.equal(
          p().entry?.plus ?? 0,
          key === 'selfTwo' ? 2 : key === 'selfAttackThree' ? 3 : 0,
          print,
        )
        assert.equal(p().entry?.def ?? 0, key === 'selfTwo' ? 2 : 0, print)
      }
    }
  }
})

test('M5: cancel prevents each bonus or draw, and empty retire does not prevent setting', () => {
  for (const key of ['drawOne', 'selfTwo', 'selfAttackThree'] as const) {
    const { card, d, p, refill, finish } = fixture()
    d().hand = [card([], 'Character', { cancel: 'characterSpark' })]
    refill(card([key]))
    finish()
    assert.equal(d().hand.length, 0)
    assert.equal(p().hand.length, 2)
    assert.equal(p().entry?.plus ?? 0, 0)
    assert.equal(p().entry?.def ?? 0, 0)
  }
  const { re, p, refill, finish } = fixture()
  p().retire = []
  const source = re('healOne')
  refill(source)
  finish()
  assert.equal(p().waiting.length, 2)
  assert.equal(p().rebirth[0]?.key, source.key)
})
