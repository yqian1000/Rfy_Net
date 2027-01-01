import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { thPrints } from '../src/th-catalog.ts'
import { thBook, sharedBook, djRules } from '../src/dj-catalog.ts'
import { djPrograms } from '../src/dj-effects.ts'
import { definition } from '../src/effect-templates.ts'
import { supportsEffects, type Print } from '../src/va-catalog.ts'

test('TH approved punctuation across all editions; source unchanged', () => {
  const raw: Print[] = JSON.parse(readFileSync(new URL('../data/th/cards.json', import.meta.url), 'utf8'))
  const changed = raw.filter((x) => thPrints.get(x.cardNumber)?.effect !== x.effect)
  assert.equal(changed.length, 12)
  for (const x of changed) {
    const text = thPrints.get(x.cardNumber)!.effect
    assert.match(
      text,
      x.entityNumber.startsWith('TH/001B')
        ? /\n【自】【エントリー】/
        : x.entityNumber.startsWith('TH/002B')
          ? /〔永夜抄〕/
          : /あなたの【Reコンボ】がすべて有効になる/,
    )
  }
})
test('TH shared bindings cover complete printed abilities for all editions', () => {
  const entities = new Set<string>()
  for (const [id, b] of thBook) {
    const x = thPrints.get(id)!
    entities.add(x.entityNumber)
    assert.equal(sharedBook.get(id), b)
    assert.ok(supportsEffects({ id, type: x.type }))
    const rules = [...djRules.values()].filter((r) => r.key.startsWith('dj/' + x.entityNumber + '/'))
    assert.equal(
      rules.length + b.templates.length,
      x.effect.split('\n').filter((l) => l.startsWith('【')).length,
      id,
    )
    for (const k of b.templates) assert.ok(definition(k))
    for (const r of rules) {
      assert.ok(x.effect.includes(r.line), id)
      if (r.op && r.event !== 'aura') assert.ok(djPrograms.has(r.key))
    }
  }
  assert.equal(entities.size, 237)
  assert.equal(thBook.size, 587)
})
import { act, choices, view, createGame, bot, type Game, type Piece, type Side } from '../src/game.ts'
import { refresh } from '../src/va.ts'

let serial = 0
function piece(id = '001B-010'): Piece {
  const x = thPrints.get('TH/' + id) ?? [...thPrints.values()].find((x) => x.entityNumber === 'TH/' + id)!
  assert.ok(x, id)
  return {
    id: x.cardNumber,
    key: ++serial,
    type: x.type,
    name: x.name,
    cost: x.cost ?? 0,
    attack: x.attack ?? 0,
    defense: x.defense ?? 0,
  }
}
function fixture() {
  const cards = (n: number) => Array.from({ length: n }, () => piece())
  const side = (seat: number): Side => ({
    seat,
    entry: piece(),
    members: [piece(), piece(), null],
    deck: cards(16),
    hand: [],
    energy: cards(6),
    retire: cards(4),
    waiting: [],
    rebirth: [],
    damage: 0,
  })
  const g: Game = {
    va: true,
    directChoices: true,
    turn: 2,
    actor: 0,
    phase: 'main',
    version: 0,
    seed: 1,
    events: [],
    players: [side(0), side(1)],
    result: null,
  }
  const p = () => g.players[0],
    d = () => g.players[1]
  const frames: string[] = [],
    activations: number[] = []
  function go(index = 0, selection?: number[]) {
    assert.ok(index >= 0, JSON.stringify(choices(g)))
    act(
      g,
      g.actor,
      g.version,
      index,
      (kind, t) => {
        frames.push(kind)
        if (kind === 'activate') activations.push((t as Piece).key)
      },
      undefined,
      selection,
    )
    if (g.pending) {
      const clone: Game = JSON.parse(JSON.stringify(g))
      assert.deepEqual(JSON.parse(JSON.stringify(choices(g))), JSON.parse(JSON.stringify(choices(clone))))
      assert.equal(view(g, 1 - g.actor).actions.length, 0)
      Object.assign(g, clone)
    }
  }
  function finish() {
    for (let i = 0; g.pending && i < 80; i++) {
      const a = choices(g)[0]
      go(0, a.batch && a.exact ? Array.from({ length: a.batch }, (_, i) => i) : undefined)
    }
    assert.ok(!g.pending)
  }
  const skill = () => go(choices(g).findIndex((x) => x.kind === 'skill'))
  function flash(id: string) {
    p().deck.push(piece(id))
    go(choices(g).findIndex((x) => x.kind === 'move'))
  }
  return { g, p, d, go, finish, skill, flash, frames, activations }
}
test('TH declaration locks payment and validates numeric index after reconnect', () => {
  const { g, p, go, skill } = fixture()
  p().members[0] = piece('001B-062')
  const x = piece('001B-062')
  p().deck.push(x)
  skill()
  assert.equal(g.pending?.title, '宣言数字（1～9）')
  assert.deepEqual(
    choices(g).map((x) => x.label),
    ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
  )
  assert.throws(() => act(g, 0, g.version, 9))
  go(x.cost - 1)
  assert.equal(p().energy.at(-1)?.key, x.key)
  assert.equal(p().energy.at(-1)?.rest, true)
  assert.equal(
    choices(g).some((x) => x.kind === 'skill'),
    false,
  )
})
test('TH D4 extra produces two notifications and independent choices', () => {
  const { g, p, flash, finish, frames } = fixture()
  p().rebirth.push(piece('001B-098'))
  flash('001B-065')
  assert.equal(g.pending?.title, '选择先结算的能力')
  assert.equal(choices(g).length, 2)
  assert.equal(frames.filter((x) => x === 'activate').length, 2)
  finish()
  assert.equal(p().entry!.plus, 8)
  assert.equal(frames.filter((x) => x === 'activate').length, 2)
})
test('TH D3 private hand selection and fixed difference', () => {
  const { p, d, flash, finish } = fixture()
  d().hand.push(piece('001B-062'))
  p().next = -2
  flash('001B-072')
  finish()
  assert.equal(p().entry!.attack, d().hand[0].attack)
})
test('TH D7 strict comparison and extra cost', () => {
  for (const [delta, extra] of [
    [1, 1],
    [1, 2],
    [0, 0],
    [-1, 0],
  ]) {
    const { g, d, flash, go, finish } = fixture()
    d().retire = Array.from({ length: 4 + delta }, () => piece())
    d().hand = [piece('001B-059'), ...Array.from({ length: extra }, () => piece())]
    flash('001B-065')
    go()
    assert.equal(!!g.pending, delta <= 0 || extra === 2)
    finish()
    assert.equal(d().waiting.length, delta <= 0 ? 1 : extra === 2 ? 3 : 0)
  }
})
test('TH Koishi supplies combo name only, never level or discard cost', () => {
  const { p, skill, g } = fixture()
  p().entry = piece('001E-012')
  p().deck.push(piece(), piece('001B-098'))
  skill()
  assert.ok(p().rebirth[0]?.thCombo)
  p().entry = piece('002B-001')
  const available = () => choices(g).some((x) => x.kind === 'skill')
  assert.ok(!available())
  p().hand.push(piece())
  assert.ok(!available())
  p().retire.push(piece())
  assert.ok(available())
  p().rebirth = []
  assert.ok(!available())
})
test('TH D8 batch with repeated position and D1 reset after move', () => {
  const { p, go, skill, g, frames } = fixture()
  p().entry = piece('001B-030')
  p().rebirth.push({ ...piece('001B-098'), name: '咒詛「魔彩光の上海人形」' })
  const x = piece('001E-007'),
    y = piece('001B-062')
  x.used = 2
  x.plus = 6
  p().waiting.push(x, y)
  skill()
  assert.equal(choices(g)[0].batch, 2)
  go(0, [0, 1])
  go()
  go()
  assert.equal(p().members[0]?.name, '人形')
  assert.equal(p().members[0]?.key, y.key)
  assert.equal(p().waiting.find((z) => z.key === x.key)?.used, undefined)
  assert.equal(p().waiting.find((z) => z.key === x.key)?.name, x.name)
  assert.ok(frames.includes('placementPause'))
  assert.ok(!g.pending)
})
test('TH all printed Spark entities resolve or fail their conditions without duplicate pieces', () => {
  const tested = new Set<string>()
  for (const [id, x] of thPrints) {
    if (
      tested.has(x.entityNumber) ||
      (!x.effect.includes('【スパーク】：') && !x.effect.match(/(^|\n)【スパーク】/))
    )
      continue
    tested.add(x.entityNumber)
    const { g, p, d, flash, finish } = fixture()
    p().hand.push(piece(), piece())
    d().hand.push(piece())
    p().waiting.push(piece(), piece('001B-089'))
    flash(id.slice(3))
    finish()
    for (const u of g.players) {
      const keys = [
        ...u.deck,
        ...u.hand,
        ...u.waiting,
        ...u.members,
        ...u.rebirth,
        ...u.energy,
        ...u.retire,
        u.entry,
      ]
        .filter(Boolean)
        .map((x) => x!.key)
      assert.equal(keys.length, new Set(keys).size, id)
    }
  }
  assert.equal(tested.size, 98)
})
test('TH all skills have legal actions with sufficient resources and can resume', () => {
  for (const r of djRules.values()) {
    if (!r.key.includes('/TH/') || r.event !== 'skill') continue
    const { p, g, finish, go } = fixture()
    const c = piece(r.key.split('/')[2])
    p().rebirth = [{ ...piece('001B-095'), thCombo: true }]
    p().hand.push(piece('001B-065'), piece())
    p().energy.push({ ...piece(), type: 'Partner' })
    p().members[2] = piece()
    if (r.levelGroup) {
      const id = [...thPrints.values()]
        .find((z) => z.type === 'Character' && z.attributes?.includes(r.levelGroup!))!
        .cardNumber.slice(3)
      p().retire = p().retire.map(() => piece(id))
      p().members[0] = piece(id)
    }
    if (r.line.startsWith('【起】【メンバー】')) p().members[1] = c
    else if (r.line.startsWith('【起】【リタイア】')) p().retire[0] = c
    else if (r.line.startsWith('【起】【控え室】')) p().waiting.push(c)
    else p().entry = c
    refresh(g)
    const i = choices(g).findIndex((a) => a.source === c.key)
    assert.ok(i >= 0, r.key)
    go(i)
    finish()
  }
})

test('TH CPU against TH, VA, DJ, including JSON resumes', () => {
  const pool = [...thPrints.values()]
  function deck(list: Print[], seed: number) {
    const chars = list.filter((x) => x.type === 'Character')
    const re = list.filter((x) => x.type === 'Rebirth')
    return [
      chars.find((x) => x.cost <= 2)!,
      ...Array.from({ length: 41 }, (_, i) => chars[(seed * 41 + i) % chars.length]),
      ...Array.from({ length: 8 }, (_, i) => re[(seed * 8 + i) % re.length]),
      ...list.filter((x) => x.type === 'Partner').slice(0, 3),
    ].map((x) => ({ ...x, id: x.cardNumber }))
  }
  const rivals = [
    pool,
    ...['dj', 'va'].map((t) =>
      (
        JSON.parse(readFileSync(new URL('../data/' + t + '/cards.json', import.meta.url), 'utf8')) as Print[]
      ).filter((x) => x.titleIds.includes(t)),
    ),
  ]
  for (let n = 0; n < 24; n++) {
    const g = createGame([deck(pool, n), deck(rivals[n % 3], n + 1)], n + 1)
    assert.equal(g.va, true)
    for (let i = 0; !g.result && i < 1000; i++) {
      act(g, g.actor, g.version, bot(g))
      if (g.pending) Object.assign(g, JSON.parse(JSON.stringify(g)))
      for (const u of g.players) {
        const keys = [
          ...u.deck,
          ...u.hand,
          ...u.waiting,
          ...u.members,
          ...u.rebirth,
          ...u.energy,
          ...u.retire,
          u.entry,
          ...(u.souls ?? []),
        ]
          .filter(Boolean)
          .map((x) => x!.key)
        assert.equal(new Set(keys).size, keys.length, 'seed ' + n)
      }
    }
    assert.ok(g.result, 'seed ' + n)
  }
})

test('TH D9 optional support and post-cancel energy payments', () => {
  const { g, p, d, go, finish } = fixture()
  g.phase = 'attack'
  p().members[0] = piece('001B-057')
  go(choices(g).findIndex((a) => a.kind === 'attack'))
  finish()
  assert.equal(p().energy.filter((x) => x.rest).length, 1)
  const t = fixture()
  const x = piece('001B-060')
  t.d().hand = [x]
  t.flash('001B-065')
  t.finish()
  assert.equal(t.d().entry?.key, x.key)
  assert.equal(t.d().energy.filter((y) => y.rest).length, 2)
})
test('TH D10 entire turn count and D11 energy-source play', () => {
  const { p, d, go, g, finish } = fixture()
  p().members[0] = piece('002B-034')
  d().sets = 1
  const re = piece('001B-095')
  d().deck.push(piece(), re)
  d().entry!.defense = 1
  g.phase = 'attack'
  p().entry!.plus = 20
  go(choices(g).findIndex((a) => a.kind === 'attack'))
  finish()
  assert.equal(d().rebirth.length, 0)
  assert.ok(d().waiting.some((x) => x.key === re.key))
  const t = fixture(),
    x = piece('001B-084')
  t.p().energy = [x, ...t.p().energy.slice(0, x.cost - 1)]
  t.go(choices(t.g).findIndex((a) => a.kind === 'play' && a.card === x.key && a.slot === 2))
  assert.equal(t.p().members[2]?.key, x.key)
  assert.equal(t.p().members[2]?.rest, false)
  assert.equal(t.p().energy.filter((y) => y.rest).length, x.cost - 1)
})
test('TH attack retirement precedes automatic entry fill and includes retired character in level', () => {
  const { p, d, g, go, finish } = fixture()
  g.phase = 'attack'
  const x = piece('002B-007')
  const y = { ...piece(), name: '魔理沙' }
  d().entry = x
  d().retire = [piece()]
  d().waiting = [y]
  p().entry!.plus = 30
  const remaining = d().deck.length
  go(choices(g).findIndex((a) => a.kind === 'attack'))
  finish()
  assert.equal(d().entry?.key, y.key)
  assert.equal(d().deck.length, remaining)
  assert.ok(!p().members[0])
})
test('TH flip members ends main, restores printed values and expires protection', () => {
  const { p, g, go, skill, finish } = fixture()
  p().members[0] = piece('002B-062')
  p().rebirth.push(piece('001B-095'))
  const before = p().members[0]!.name
  skill()
  finish()
  assert.equal(g.phase, 'attack')
  assert.deepEqual(p().members[0]?.mask, [1, 1, 1])
  go(choices(g).findIndex((a) => a.kind === 'end'))
  finish()
  assert.equal(p().members[0]?.name, before)
  assert.ok(!p().members[0]?.shield && !p().members[0]?.mask)
})
test('TH all 71 automatic abilities enter an actual event window', () => {
  const autos = [...djRules.values()].filter((r) => r.key.includes('/TH/') && r.line.startsWith('【自】'))
  const rows = autos.map((r) => ({
    id: r.key.split('/')[2],
    event: r.event,
    group: r.group,
    levelGroup: r.levelGroup,
  }))
  rows.push({ id: '002B-006', event: 'support', group: undefined, levelGroup: undefined })
  assert.equal(rows.length, 71)
  for (const { id, event, group, levelGroup } of rows) {
    const { p, d, g, go, finish, flash, activations } = fixture()
    const c = piece(id)
    const withGroup = (attr?: string) =>
      attr
        ? piece(
            [...thPrints.values()]
              .find((x) => x.type === 'Character' && x.attributes?.includes(attr))!
              .cardNumber.slice(3),
          )
        : piece()
    for (const u of [p(), d()]) {
      u.energy.push(piece(), piece())
      u.waiting.push(withGroup('紺珠伝'), {...piece(),name:'霊夢'}, {...piece(),name:'魔理沙'})
      u.members = [withGroup(levelGroup), withGroup(levelGroup), withGroup(levelGroup)]
      u.retire = Array.from({ length: 5 }, () => withGroup(levelGroup))
      u.rebirth = [{ ...piece('001B-095'), thCombo: true }]
    }
    const take = (kind: string, slot?: number) =>
      go(choices(g).findIndex((a) => a.kind === kind && (slot === undefined || a.slot === slot)))
    const attack = () => {
      g.phase = 'attack'
      take('attack', 0)
    }
    switch (event) {
      case 'fromHand':
      case 'nonDeck':
      case 'otherMember':
      case 'member':
      case 'handMember':
        p().hand = event === 'nonDeck' || id === '002B-056' ? [c, piece()] : [c]
        if (id === 'PR-0008') d().members = [piece('001B-065'), piece('001B-065'), null]
        take('play', event === 'nonDeck' || event === 'fromHand' ? -1 : 2)
        break
      case 'attack':
      case 'defeat':
        p().entry = c
        d().damage = 30
        attack()
        break
      case 'support':
      case 'dual':
      case 'allyAttack':
        p().members[0] = c
        p().entry = withGroup(group)
        p().entry!.name = '霊夢 橙'
        p().hand.push(piece())
        attack()
        break
      case 'onBlock':
        d().entry = withGroup('永夜抄')
        d().entry!.name = '輝夜'
        d().hand = [c]
        attack()
        break
      case 'onCancel':
        d().hand = [c]
        p().members[2] = null
        flash('001B-065')
        break
      case 'ownEnd':
      case 'bothEnd':
        p().entry = c
        g.phase = 'attack'
        take('end')
        break
      case 'battle':
        p().entry = c
        take('battle')
        break
      case 'enemyBattle':
        if (id === '002B-086') d().members[0]!.name = '千亦'
        d().entry = c
        take('battle')
        break
      case 'set':
        p().hand.push(c)
        take('set')
        break
      case 'retired':
      case 'attackLost':
        d().entry = c
        d().damage = 30
        attack()
        break
      case 'paLost':
        d().entry = c
        g.phase = 'attack'
        for (const x of p().energy.slice(0, 3)) x.type = 'Partner'
        take('pa', 0)
        break
      case 'memberLost':
      case 'enemyLoss':
      case 'boardLost':
        d().entry = c
        p().members[2] = null
        flash('001T-005')
        break
      default:
        assert.fail(event)
    }
    finish()
    assert.ok(activations.includes(c.key), id + ' ' + event + ' ' + JSON.stringify(g.events))
  }
})
test('TH Q371 turn player proposes, opponent agrees or interrupts, no-op repeats collapse', () => {
  for (const n of [0, 3, 10000]) {
    const { g, p, d, flash, go, finish } = fixture()
    d().retire[0] = piece('002B-058')
    d().retire[1] = piece('001B-065')
    flash('002B-058')
    go()
    go()
    const answer = (n: number) => act(g, g.actor, g.version, 0, undefined, undefined, undefined, n)
    assert.equal(g.actor, 0)
    assert.equal(g.pending?.title, '声明复制循环次数')
    assert.throws(() => answer(0))
    answer(10000)
    assert.equal(g.actor, 1)
    assert.throws(() => answer(10001))
    assert.throws(() => answer(1.1))
    Object.assign(g, JSON.parse(JSON.stringify(g)))
    answer(n)
    finish()
    assert.equal(p().entry?.plus ?? 0, n ? 4 : 0)
  }
})
test('TH Q287 recovers a Rebirth with Cancel and D5 never partially swaps protected entry', () => {
  const { p, go, g, finish } = fixture()
  p().hand.push(piece('002B-015'), piece())
  const x = piece('002B-099')
  p().waiting.push(x)
  go(choices(g).findIndex((a) => a.kind === 'play' && a.slot === -1))
  finish()
  assert.ok(p().hand.some((y) => y.key === x.key))
  const t = fixture()
  t.p().entry = piece('001B-048')
  t.d().entry!.shield = 'all'
  const old = t.d().members[0]!.key,
    entry = t.d().entry!.key
  t.skill()
  t.finish()
  assert.equal(t.d().entry?.key, entry)
  assert.equal(t.d().members[0]?.key, old)
})
test('TH Q371 keeps a cancellation window on the repeated copy', () => {
  const { g, d, flash, go, finish } = fixture()
  d().retire[0] = piece('002B-058')
  d().hand = [piece('002B-083')]
  flash('002B-058')
  go()
  assert.equal(g.pending?.response, '取消')
  go(1)
  go()
  const count = (n: number) => act(g, g.actor, g.version, 0, undefined, undefined, undefined, n)
  count(3)
  count(2)
  go()
  assert.equal(g.pending?.response, '取消')
  finish()
  assert.equal(d().hand.length, 0)
})
test('TH every blocker and Cancel edition family can respond in a matching window', () => {
  const ids = new Set<string>()
  for (const x of thPrints.values()) {
    const line = x.effect.split('\n').find((l) => /^【(ブロッカー|キャンセル)】/.test(l))
    if (!line || ids.has(x.entityNumber)) continue
    ids.add(x.entityNumber)
    const { g, d, go, flash, finish } = fixture()
    const card = piece(x.cardNumber.slice(3))
    d().hand = [card]
    if (line.startsWith('【ブロッカー】')) {
      const attr = line.match(/〔([^〕]+)〕/)?.[1]
      if (attr)
        d().entry = piece(
          [...thPrints.values()]
            .find((y) => y.type === 'Character' && y.attributes?.includes(attr))!
            .cardNumber.slice(3),
        )
      g.phase = 'attack'
      go(choices(g).findIndex((a) => a.kind === 'attack'))
      assert.equal(g.pending?.response, '阻挡', card.id)
    } else {
      flash('001B-065')
      go()
      assert.equal(g.pending?.response, '取消', card.id)
    }
    finish()
    assert.ok(!d().hand.some((z) => z.key === card.key))
  }
  assert.equal(ids.size, 17)
})
test('TH D13 removes both boards except source and protected targets, then refills', () => {
  for (const decline of [false, true]) {
    const { p, d, flash, go, finish, g } = fixture()
    p().hand.push(piece(), piece())
    const target = d().entry!.key
    const safe = d().members[0]!
    safe.shield = 'char'
    const count = d().deck.length
    flash('001B-025')
    go()
    assert.equal(g.pending?.title, '弃掉所有手牌？')
    go(decline ? 1 : 0)
    finish()
    assert.equal(p().entry?.id, 'TH/001B-025')
    assert.equal(p().hand.length, decline ? 2 : 0)
    assert.equal(p().members.filter(Boolean).length, decline ? 3 : 0)
    assert.equal(d().members.filter(Boolean).length, decline ? 2 : 1)
    assert.equal(d().members[0]?.key, safe.key)
    assert.equal(
      d().waiting.some((x) => x.key === target),
      !decline,
    )
    assert.equal(d().deck.length, count - Number(!decline))
  }
})
test('TH Q61 member leaving in D13 still sees every simultaneous casualty', () => {
  const { d, p, flash, go, g, finish } = fixture()
  d().members[0] = piece('001E-001')
  d().rebirth = [piece('001B-095')]
  p().hand = [piece()]
  flash('001B-025')
  go()
  go()
  assert.equal(g.pending?.title, '选择先结算的能力')
  assert.equal(choices(g).length, 3)
  finish()
  assert.equal(d().hand.length, 3)
})
test('TH mill at last card refreshes before charging energy', () => {
  const { p, skill, finish } = fixture()
  p().entry = piece('002B-041')
  p().deck = [piece('002B-042')]
  p().waiting = [piece(), piece(), piece()]
  skill()
  finish()
  assert.equal(p().energy.length, 7)
  assert.ok(p().energy.at(-1)?.rest)
  assert.ok(p().entry)
})
test('TH all 98 spark entities reach activation with their level and combo enabled', () => {
  const done = new Set<string>()
  for (const row of thPrints.values()) {
    const line = row.effect.split('\n').find((x) => x.startsWith('【スパーク】'))
    if (!line || done.has(row.entityNumber)) continue
    const { p, flash, finish, activations } = fixture()
    const attr = line.match(/本領発揮Lv.】?〔([^〕]+)〕/)?.[1]
    if (attr) {
      const id = [...thPrints.values()]
        .find((x) => x.type === 'Character' && x.attributes?.includes(attr))!
        .cardNumber.slice(3)
      p().retire = Array.from({ length: 5 }, () => piece(id))
    }
    p().rebirth = [piece('001B-095')]
    p().waiting.push(piece('001B-065'))
    p().hand = [piece('001B-065'), piece('001B-095')]
    flash(row.cardNumber.slice(3))
    finish()
    assert.ok(activations.length, row.entityNumber)
    done.add(row.entityNumber)
  }
  assert.equal(done.size, 98)
})
test('TH printed movement costs and shared Rebirth skills can be activated and resumed', () => {
  for (const id of ['002B-018', '002B-098', 'PR-0007']) {
    const { p, g, go, finish, activations } = fixture()
    const c = piece(id)
    if (c.type === 'Rebirth') p().rebirth.push(c)
    else p().members[0] = c
    const action = choices(g).findIndex((a) => a.kind === 'skill' && a.source === c.key)
    assert.equal(choices(g)[action].cost, id === '002B-018' ? 3 : 0)
    go(action)
    finish()
    assert.ok(activations.includes(c.key))
  }
})

test('待机效果按触发实例选择，保留最后一条和来源位置', () => {
  const { g, p, flash, go, finish } = fixture()
  g.standbyQueue = true
  p().rebirth.push(piece('001B-098'))
  flash('001B-065')
  const rows = choices(g).filter((a) => a.standby)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].standby!.location, '参赛区')
  assert.equal(rows[0].standby!.id, rows[1].standby!.id)
  go(1)
  assert.equal(choices(g).filter((a) => a.standby).length, 1)
  finish()
  assert.equal(p().entry!.plus, 8)
})

test('单条可选待机效果能直接跳过', () => {
  const { g, flash, go, activations } = fixture()
  g.standbyQueue = true
  flash('001B-035')
  const rows = choices(g).filter((a) => a.standby)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].standby!.skip, 1)
  go(rows[0].standby!.skip!)
  assert.ok(!g.pending)
  assert.deepEqual(activations, [])
})

test('TH/001B-022 requires the named Rebirth before entering standby', () => {
  for (const enabled of [false, true]) {
    const { g, p, go } = fixture()
    g.standbyQueue = true
    g.phase = 'attack'
    p().members[0] = piece('001B-022')
    p().entry = piece('001B-022')
    p().rebirth = [{ ...piece('001B-095'), name: enabled ? '神術「吸血鬼幻想」' : '其他 Rebirth' }]
    go(choices(g).findIndex(a => a.kind === 'attack' && a.slot === 0))
    assert.equal(choices(g).some(a => a.standby?.id === 'TH/001B-022'), enabled)
  }
})
