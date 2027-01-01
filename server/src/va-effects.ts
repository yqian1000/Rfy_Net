import { sparkStep } from './effect-templates.ts'
import { lv, ch, re, energy, mem, board, named, distinct, spark, chOrRe } from './effect-selectors.ts'

import type { Piece } from './game.ts'
import {
  EffectRegistry,
  after,
  effects,
  when,
  type Aura,
  type ContinuousRules,
  type AuraRule,
  auraFor,
  type Context,
  type Maybe,
  type Operations,
} from './effect-engine.ts'

export const auras = new Map<string, Aura>()
for (const key of ['96', 'P1']) auras.set(key, { attack: 2, defense: 3 })
for (const key of ['100', '101', 'T17', 'P3']) auras.set(key, { attack: 1, defense: 1 })
for (const key of ['99', '95', 'P2', 'P5', 'T18'])
  auras.set(key, { attack: key === '99' ? 3 : 1, defense: 0, firstAttack: true })
export const blockers = new Set(['16', '27', '40', '91', 'T12'])
export const cancels = new Map<string, 'characterSpark' | 'sparkOrCancel'>([
  ['4', 'characterSpark'],
  ['88', 'characterSpark'],
  ['T8', 'characterSpark'],
  ['101', 'sparkOrCancel'],
])

// Optional target or payment comes first. Other effects still require their own confirmation.
export const directTargets = new Set([
  's15',
  '59',
  's54',
  '4',
  '16',
  's26',
  's34',
  's61',
  's65',
  's98',
  's100',
  '97',
  's5',
  's7',
  's8',
  's33',
  's42',
  's48',
  's56',
  'sT9',
  's63',
  's76',
  '2b',
  '18',
])
export const programs = new EffectRegistry<Context>()
const removeMember = effects.remove<Context>(1, (ctx) => ctx.enemy())
const discardMember = effects.discardOne<Context>(({ own }) => own(true))
const waitingBonus = ({ p }: Operations) => p.waiting.length >> 1
const energyBonus = ({ p }: Operations) => energy(p).length
const entry = ({ p }: Operations) => p.entry

export const vaSparks = {
  drawOne: ['21', 'T14'],
  healOne: ['95', 'P2', 'P5', 'T18'],
  selfTwo: ['10', '28', '39', '78'],
  selfAttackThree: ['89'],
} as const
for (const key of Object.keys(vaSparks) as (keyof typeof vaSparks)[])
  programs.register(vaSparks[key].map((id) => 's' + id).join(' '), sparkStep(key))

programs.register('87', effects.draw())

programs.register('s71', effects.buff(3, 3))

programs.register('s92', ({ d, enemy, buff }) => {
  buff(enemy(false, [d.entry]), -2)
})

programs.register(
  's25',
  effects.buff(({ p }) => p.retire.length),
)

programs.register('s31', effects.buff(energyBonus, energyBonus))

programs.register(
  's36',
  effects.buff((ctx) => energyBonus(ctx) >> 1),
)

programs.register(
  's48',
  after<Context>(
    discardMember,
    'all',
    effects.draw(),
    effects.buff(waitingBonus, waitingBonus),
  ),
)

programs.register('s60', effects.buff(waitingBonus, waitingBonus))

programs.register(
  's3',
  when<Context>(({ p }) => distinct(board(p)) >= 3, effects.buff(3, 3)),
  when<Context>(({ p }) => distinct(board(p)) >= 5, removeMember),
)

programs.register('s5', ({ p, c, pick, discard, place }) => {
  if (discard(pick(energy(p), true))) place(p, c)
})

programs.register('s15', ({ s, p, c, place, yes, mode, optionalSlot }) => {
  if (s.directChoices) return optionalSlot(true)
  if (p.members.includes(null) && (mode || yes(p, '移至空席？'))) place(p, c, true)
})

programs.register('s7', ({ p, w, h, behind, pick, discard, move }) => {
  if (behind && discard(pick(h, true))) move(p, pick(w.filter(re)), 'rebirth')
})

programs.register('s8', ({ d, own, enemy, discard, move }) => {
  if (discard(own(true))) move(d, enemy(false, [d.entry]), 'bottom')
})

programs.register('s20 sT15 72', removeMember)

programs.register('s26', ({ p, c, h, pick, move }) => {
  let x: Maybe
  x = pick(
    h.filter((z) => named(z, '観鈴')),
    true,
  )
  if (x) {
    move(p, c, 'hand')
    move(p, x, 'entry')
    p.misuzu = (p.misuzu || 0) + 1
  }
})

programs.register('s32', ({ p, w, pick, move }) => {
  move(p, pick(w), 'energy', true)
})

programs.register('s33', ({ p, d, own, enemy, move }) => {
  if (energy(p).length >= 5 && move(p, own(true), 'energy', true)) move(d, enemy(), 'energy', true)
})

programs.register('s34', ({ p, own, move }) => {
  move(p, own(true), 'energy', true)
})

programs.register('s35', ({ enemy }) => {
  let x: Maybe
  x = enemy()
  if (x) x.rest = true
})

programs.register('s38', ({ p, discard }) => {
  mem(p).forEach(discard)
})

programs.register('s42', ({ p, c, h, pick, buff, move }) => {
  if (move(p, pick(h.filter(chOrRe), true), 'energy', true)) buff(c, 2)
})

programs.register('s49', ({ c, pick, revive, buff, mode, modes }) => {
  if ((mode ?? pick(modes, false, '选择效果')) === modes[0]) revive()
  else buff(c, 4)
})

programs.register('s54', ({ P, D, c, buff, move, ask }) => {
  let n: number
  n = 0
  for (const u of [P, D]) if (move(u, ask(u, '可送一名成员到休息室', mem(u), true), 'waiting')) n++
  if (n) buff(c, 1, 1)
})

programs.register(
  's56 sT9',
  after<Context>(discardMember, 'all', effects.buff(0, 2)),
)

programs.register('s61', ({ p, pick, own, move, place }) => {
  let x: Maybe, y: Maybe, n: number
  x = own(true)
  y = x && pick(p.retire.filter(ch))
  if (y) {
    n = p.members.indexOf(x!)
    move(p, x, 'retire')
    place(p, y, false, false, n)
  }
})

programs.register('s63', ({ c, h, pick, discard, buff }) => {
  if (discard(pick(h.filter(ch), true))) buff(c, 4, 4)
})

programs.register(
  's64',
  when<Context>(({ w }) => w.length >= 7, removeMember),
)

programs.register(
  's65',
  after<Context>(
    effects.remove<Context>(1, ({ d, enemy }) => enemy(true, mem(d).filter((z) => z.rest))),
    'all',
    ({ p, d, pick, move, targets }) => {
      const x = pick([...mem(p), ...targets(d, mem(d))])
      move(x && mem(p).includes(x) ? p : d, x, 'waiting')
    },
  ),
)

programs.register('s74', ({ p, d, c, reveal, buff, move }) => {
  let l: Piece[], n: number
  l = [reveal(p, 1)[0], reveal(d, 1)[0]]
  n = l.filter(spark).length
  if (n === 2) n += 2
  buff(c, n, n)
  move(p, l[0], 'bottom')
  move(d, l[1], 'bottom')
})

programs.register('s76', ({ p, c, own, move }) => {
  if (move(p, own(true), 'bottom')) c.noPA = true
})

programs.register('s77', ({ p, d, r, move }) => {
  if (r >= 6) {
    for (const z of mem(p)) move(p, z, 'hand')
    for (const z of mem(d)) if (!z.shield) move(d, z, 'hand')
  }
})

programs.register('s86', effects.buff(2), ({ c }) => {
  c.noBlock = true
})

programs.register('s87', ({ p, d, w, pick, place }) => {
  let n: number
  for (n = 0; n < 3; n++)
    if (
      !place(
        p,
        pick(
          w.filter((z) => named(z, '天使')),
          true,
        ),
        false,
        true,
      )
    )
      break
  if (board(p).filter((z) => named(z, '天使')).length >= 3)
    for (const z of mem(d)) if (!z.shield) z.rest = true
})

programs.register(
  's97',
  effects.remove<Context>(1, ({ enemy, d }) =>
    enemy(
      false,
      mem(d).filter((z) => z.rest),
    ),
  ),
)

programs.register('s98', ({ own, discard }) => {
  let n: number
  for (n = 0; n < 2; n++) if (!discard(own(true))) break
})

programs.register('s99', effects.charge(2))

programs.register('s100', effects.revive())

programs.register(
  'sP3 sT17',
  effects.remove<Context>(
    ({ r }) => r,
    ({ enemy, d }) => enemy(false, [d.entry, ...mem(d)]),
  ),
)

programs.register('a1 sT13', ({ p, k, pick, discard, reveal, move, place }) => {
  let x: Maybe, l: Piece[]
  if (k === 'a1' && distinct(board(p)) < 5) return
  l = reveal(p, k === 'a1' ? 3 : 2)
  x = pick(l.filter(ch), true)
  if (x) {
    if (k === 'a1' && pick(['放置到前排', '放置到成员区']) === '放置到前排') move(p, x, 'entry')
    else place(p, x)
  }
  l.filter((z) => z !== x).forEach(discard)
})

programs.register('a7', ({ p, c, discard }) => {
  discard(c)
  p.next = (p.next || 0) + 3
})

programs.register('a13', ({ p, c, e, move, log }) => {
  log(p, '公开 ' + c.name)
  if (named(e, '名雪')) {
    move(p, e, 'hand')
    move(p, c, 'entry')
  }
})

programs.register('a19 aT3', ({ s, c, k, e, frame, refresh }) => {
  let x: Maybe
  x = k === 'a19' ? c : e
  if (!x) return
  x.mask = x === c ? [1, 1, 1] : [2, 4, 5]
  x.name = x === c ? '黄色いバンダナ' : '人形'
  x.cost = x.mask[0]
  x.later = x === c ? 'band' : 'drop'
  refresh(s)
  frame('flip', x.key)
  if (x !== c) s.force = true
})

programs.register('a23', ({ p, c, pick, place }) => {
  pick(p.energy.filter((z) => !z.rest && z.type === 'Partner'))!.rest = true
  place(p, c, true)
})

programs.register('a30', ({ s, p, c, w, behind, pick, move }) => {
  let n: number
  if (behind) {
    move(p, c, 'energy', true)
    for (n = 0; n < 2; n++) move(p, pick(w), 'energy', true)
  }
  s.force = true
})

programs.register('a37', ({ p, c, h, pick, move }) => {
  let x: Maybe
  x = pick(h.filter(ch))
  if (x) {
    move(p, c, 'hand')
    move(p, x, 'entry')
  }
})

programs.register('a38', ({ p, w, pick, move, place }) => {
  let x: Maybe
  if (mem(p).length === 1)
    for (const name of ['あゆ', '静流']) {
      x = pick(w.filter((z) => named(z, name)))
      if (x) {
        if (!p.members.includes(null) || pick(['放置到前排', '放置到空席成员区']) === '放置到前排')
          move(p, x, 'entry')
        else place(p, x, true)
      }
    }
})

programs.register('a45', ({ p, c, pick, move, place }) => {
  let x: Maybe
  if (energy(p).length >= 13 && place(p, c)) {
    move(p, pick(energy(p).filter(ch)), 'entry')
    while ((x = pick(energy(p).filter(re), true))) move(p, x, 'rebirth')
  }
})

programs.register('a46', ({ p, w, e, pick, move, place }) => {
  move(p, e, 'hand')
  p.next = (p.next || 0) + 2
  if (mem(p).length === 1) place(p, pick(w.filter(ch), true), true)
})

programs.register('a51 a52', ({ p, d, c, k, e, move }) => {
  if (k === 'a52' || (e && d.entry && e.cost < d.entry.cost)) move(p, c, 'entry')
})

programs.register('a55', ({ p, c, w, h, pick, discard, move }) => {
  discard(c)
  discard(pick(h))
  move(p, pick(w.filter(ch)), 'hand')
})

programs.register('a57', effects.buff(2, 1, entry))

programs.register('a57w', ({ p, c, w, place }) => {
  if (w.length >= 18) place(p, c, true)
})

programs.register('a68', ({ p, e, enqueueSpark, hasSpark }) => {
  if (e && hasSpark(e)) enqueueSpark(p, e)
})

programs.register('a69', ({ p, c, revive, move }) => {
  let n: number
  move(p, c, 'bottom')
  for (n = 0; n < 2; n++) if (!revive(true)) break
})

programs.register('a75', ({ p, w, pick, place }) => {
  let x: Maybe
  x = pick(w.filter(ch))
  if (x && place(p, x)) x.shield = 'all'
})

programs.register('a82', ({ p, c, w, e, pick, buff, move, place }) => {
  let x: Maybe
  move(p, c, 'bottom')
  place(p, pick(w.filter(ch), true), true)
  x = move(p, pick(w.filter(re), true), 'rebirth')
  if (named(x, '数多の綺羅星たちの物語')) buff(e, 1)
})

programs.register('a84', ({ s, p, d, h, pick, enemy, place }) => {
  place(p, pick(h.filter(ch), true))
  for (const z of [enemy(), pick(energy(d))]) if (z) z.freeze = s.turn + 1
})

programs.register('a94', ({ s, p, e, pick, discard, reveal, remove, enqueueSpark, hasSpark }) => {
  let x: Maybe, y: Maybe, l: Piece[]
  l = reveal(p, 2)
  x = pick(l, true)
  y = ch(x)
    ? pick(
        l.filter((z) => z !== x && ch(z)),
        true,
      )
    : undefined
  for (const z of l)
    if (z === x || z === y) {
      remove(p, z)
      ;(e!.souls ??= []).push(z)
    } else discard(z)
  l = l.filter((z) => (z === x || z === y) && hasSpark(z))
  while ((x = pick(l, true, '发动魂闪光'))) {
    enqueueSpark(p, e!, x)
    l.splice(l.indexOf(x), 1)
  }
})

programs.register('aT2', ({ p, c, draw, place }) => {
  if (place(p, c, true)) draw(p)
})

programs.register('aT11', effects.buff(2))

programs.register('aT16', ({ p, c, e, r, buff, move, place, remove }) => {
  let n: number
  n = p.members.indexOf(c)
  remove(p, c)
  place(p, e, false, false, n)
  move(p, c, 'entry')
  if (r >= 3) buff(c, 4)
})

programs.register(
  '2',
  when<Context>(
    ({ s }) => s.fight === 1,
    effects.stand(({ c }) => [c]),
  ),
)

programs.register('2b', ({ p, c, w, pick, discard, place }) => {
  if (discard(pick(energy(p), true)) && w.includes(c)) place(p, c, true)
})

programs.register('4', ({ s, p, c, w, place, yes, mode, optionalSlot }) => {
  if (s.directChoices && w.includes(c)) return optionalSlot(false, true)
  if (w.includes(c) && (mode || yes(p, '横置登场？'))) place(p, c, false, true)
})

programs.register('9', removeMember, removeMember)

programs.register('11', ({ p, c, discard }) => {
  if (mem(p).includes(c)) discard(c)
})

programs.register('13', ({ c, e, buff }) => {
  if (c === e) buff(c, 4)
})

programs.register('67', ({ s, c, reference, e, buff, refresh }) => {
  if (c === e) {
    if (typeof reference === 'number') buff(c, reference)
    refresh(s)
    if (c.attack >= 10) c.solo = true
  }
})

programs.register('14', ({ ref, behind }) => {
  if (behind && ref) ref.hit = (ref.hit || 0) + 1
})

programs.register('16', ({ p, pick, move }) => {
  move(
    p,
    pick(
      mem(p).filter((z) => named(z, '名雪')),
      true,
    ),
    'bottom',
  )
})

programs.register('17', ({ p, c, h, pick, discard, draw, buff }) => {
  discard(pick(h))
  buff(c, 5)
  if (!h.length) draw(p)
})

programs.register('18', ({ c, h, pick, discard }) => {
  if (discard(pick(h, true))) {
    c.next = true
    c.later = 'drop'
  }
})

programs.register('24', ({ p, ref, w, move }) => {
  if (ref && w.includes(ref)) move(p, ref, 'hand')
})

programs.register('29', ({ p, c, w, pick, discard, place, yes }) => {
  if (energy(p).length >= 13 && yes(p, '消耗全部能量？')) {
    energy(p).forEach(discard)
    for (const name of ['渚', '汐']) place(p, pick(w.filter((z) => named(z, name))))
    c.fixed = 13
    p.ban = true
  }
})

programs.register('37', ({ p, pick, move, ask, log }) => {
  let x: Maybe, l: Piece[], n: number
  l = p.deck.slice(-3).reverse()
  ask(p, '查看牌顶 ' + l.map((z) => z.name).join('、'), ['继续'], true)
  for (n = 0; n < 2; n++) {
    x = pick(l.filter(re), true)
    if (!x) break
    log(p, '展示 ' + x.name)
    move(p, x, 'hand', false, true, true)
    l.splice(l.indexOf(x), 1)
  }
  while (l.length) {
    x = pick(l, false, '先选择较上方的牌')!
    move(p, x, 'bottom')
    l.splice(l.indexOf(x), 1)
  }
})

programs.register('43', ({ p, w, pick, pay, move }) => {
  if (pay(3)) move(p, pick(w), 'energy', true)
})

programs.register('44', ({ p, w, pick, move }) => {
  if (mem(p).length === 3) move(p, pick(w.filter(ch)), 'energy', true)
})

programs.register('50', ({ p, r, move, yes }) => {
  if (r >= 6 && yes(p, '成员全部充能？')) for (const z of mem(p)) move(p, z, 'energy')
})

programs.register('53', ({ p, c, w, pick, move, yes }) => {
  let x: Maybe, l: Piece[], n: number
  if (w.length >= 7 && yes(p, '回牌底保护成员？')) {
    move(p, c, 'bottom')
    l = mem(p)
    for (n = 0; n < 2 && l.length; n++) {
      x = pick(l)!
      x.shield = 'char'
      l.splice(l.indexOf(x), 1)
    }
  }
})

// Q235: the recovery is independent of whether a character was placed.
programs.register(
  '59',
  ({ p, h, pick, place }) => place(p, pick(h.filter(ch), true)),
  ({ s, p, ref, w, behind, pick, move, yes }) => {
    if (!behind || !ref || !w.includes(ref)) return
    if (s.directChoices) move(p, pick([ref], true), 'hand')
    else if (yes(p, '回收 ' + ref.name + '？')) move(p, ref, 'hand')
  },
)

programs.register('70', ({ p, c, w, e, pick, buff, move, place, yes }) => {
  if (yes(p, '回牌底发动？')) {
    move(p, c, 'bottom')
    place(p, pick(w))
    buff(e, 1)
  }
})

programs.register('73', ({ P, D, p, revive, pay, reveal, move, ask }) => {
  let x: Maybe, l: Piece[]
  if (pay(2)) {
    for (const u of [P, D]) {
      l = reveal(u, 2)
      x = ask(u, '选择设置', l.filter(re))
      move(u, x, 'rebirth')
      for (const z of l) if (z !== x) move(u, z, 'waiting')
    }
    if (p.rebirth.length) revive(true)
  }
})

programs.register('80', effects.buff(1, 0, entry))

programs.register('81', ({ c, ref }) => {
  if (named(ref, '瑚太朗', 'ポチ', '小鳥', '篝')) c.hit = (c.hit || 0) + 3
})

programs.register('89', ({ s, d, pick }) => {
  let x: Maybe
  x = pick(energy(d))
  if (x) x.freeze = s.turn + 1
})

programs.register('93', ({ p, d, e, buff, ask }) => {
  ask(p, '对方手牌 ' + d.hand.map((z) => z.name).join('、'), ['继续'], true)
  buff(e, 1)
})

programs.register('97', ({ p, w, pick, move }) => {
  move(p, pick(w.filter(ch), true), 'hand')
})

programs.register('98', ({ d, r, enemy, kill }) => {
  if (r >= 3) kill(enemy(false, [d.entry, ...mem(d)]))
})

programs.register('T1', ({ p, c, ref, move, yes }) => {
  if (yes(p, '回牌底加攻？')) {
    move(p, c, 'bottom')
    if (ref) ref.hit = (ref.hit || 0) + 3
  }
})

programs.register('T4', ({ c, behind, buff }) => {
  if (behind) {
    buff(c, 3)
    c.later = 'drop'
  }
})

programs.register('T6', effects.charge(1))

// Event bindings use source entity keys. The adapter supplies the event's region and reference.
export const triggers = {
  support: ['2', '14', '43', '53', 'T1'],
  attack: ['29', '81', 'T4'],
  retireOpponent: ['9', '18', '89', 'T6'],
  mainStart: ['50', '70'],
  set: ['97', '98'],
  memberFromEntry: ['44'],
  memberFromOther: ['37', '72', '73', '80', '87'],
  memberFromHand: ['93'],
}
for (const ids of Object.values(triggers))
  for (const key of ids) if (!programs.has(key)) throw Error('Missing event effect ' + key)

export const active = {
  members: '1 19 38 46 55 57 68 69 82 T3 T16',
  entry: '7 30 37 75 84 T11',
  waiting: '23 45 51 52 57 T2',
  hand: '13',
  rebirth: '94',
}

const stats = (attack = 0, defense = 0) => ({ attack, defense })
export const continuousRules: ContinuousRules = {
  entry: new Map<string, AuraRule>([
    ['22', (_, p) => (lv(p) >= 5 && p.hand.length ? stats(p.hand.length) : undefined)],
    [
      '47',
      (_, p) => (p.waiting.length >= 2 ? stats(p.waiting.length >> 1, p.waiting.length >> 1) : undefined),
    ],
    ['T10', (_, p) => (p.rebirth.length && p.waiting.length >= 2 ? stats(p.waiting.length >> 1) : undefined)],
  ]),
  rebirth: new Map([...auras.keys()].map((key) => [key, (g) => auraFor(auras, key, g)])),
  members: new Map<string, AuraRule>([
    [
      '6',
      (_, p) =>
        ch(p.entry) && lv(p) >= 5 && distinct(mem(p)) === mem(p).length
          ? stats(Number(distinct(board(p)) === lv(p)), 1)
          : undefined,
    ],
    [
      '58',
      (_, p) => (ch(p.entry) && p.waiting.length >= 5 ? stats(Number(p.waiting.length >= 7), 1) : undefined),
    ],
    [
      '62',
      (g, p, m) =>
        g.fight === 1 && g.supportKey === m.key && lv(p) >= 3 && mem(p).length < 3 ? stats() : undefined,
    ],
    ['83', (_, p) => (lv(p) >= 6 ? stats() : undefined)],
    ['85', (g, p) => ((g.pending?.base?.actor ?? g.actor) === p.seat ? stats() : undefined)],
    ['90', () => stats()],
  ]),
}
