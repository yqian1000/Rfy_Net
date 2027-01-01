import type { Action, Game, Piece, Side } from './game.ts'
import {
  EffectRegistry,
  after,
  effects,
  sequence,
  type Context,
  type Maybe,
  type Step,
} from './effect-engine.ts'
import {
  ch,
  re,
  lv,
  mem,
  matchesCard,
  type CardFilter,
  type CardRole,
  type Eligible,
} from './effect-selectors.ts'

// Stable semantic keys. T numbers are audit references only, never saved or used for matching.
type Event =
  | 'spark'
  | 'skill'
  | 'fromHand'
  | 'support'
  | 'block'
  | 'cancel'
  | 'attackDelay'
  | 'battleStart'
  | 'continuous'
  | 'response'
interface Definition {
  event: Event
  text: string
  level?: number
  direct?: boolean
  cost?: number
  zone?: 'members' | 'rebirth'
  step?: Step<Context>
}
function flash(text: string, step: Step<Context>, level = 0, direct = false): Definition {
  return { event: 'spark', text, step, level, direct }
}
function skill(
  text: string,
  step: Step<Context>,
  cost = 0,
  zone: 'rebirth' | 'members' = 'rebirth',
): Definition {
  return { event: 'skill', text, step, cost, zone }
}
function auto(event: Event, text: string, step: Step<Context>, level = 0, direct = false): Definition {
  return { event, text, step, level, direct }
}
const hit = (ref: Maybe, n: number) => {
  if (ref) ref.hit = (ref.hit || 0) + n
}
const revealTwo: Step<Context> = ({ p, pick, reveal, place, discard }) => {
  const cards = reveal(p, 2),
    chosen = pick(cards.filter(ch), true, '选择登场角色')
  if (chosen) place(p, chosen)
  for (const card of cards) if (card !== chosen) discard(card)
}
const delay: Step<Context> = ({ p, c }) => {
  if (p.entry === c && ch(c)) c.readyOnAttack = (c.readyOnAttack ?? 0) + 1
}
const removeMember = effects.remove<Context>(1, (x) => x.enemy())
const removeRested = effects.remove<Context>(1, ({ d, enemy }) =>
  enemy(
    false,
    mem(d).filter((m) => m.rest),
  ),
)
const definitions = {
  drawOne: flash('抽一张牌', effects.draw()),
  healOne: flash('回复一点', effects.heal()),
  selfTwo: flash('本回合自身 ATK +2 / DEF +2', effects.buff(2, 2)),
  selfAttackThree: flash('本回合自身 ATK +3', effects.buff(3)),
  drawTwo: flash('抽两张牌', effects.draw(2)), // T15
  bounce: flash('可将一名己方成员返回手牌', ({ p, own, move }) => move(p, own(true), 'hand'), 0, true), // T18
  partners: skill('重置全部伙伴（即使没有可重置的伙伴也消耗本回合次数）', ({ p, eligible }) => {
    for (const x of p.energy) if (x.type === 'Partner' && eligible(x)) x.rest = false
  }), // T19
  copy: flash(
    '选择休息室角色的闪光，设置本卡并发动',
    ({ p, c, w, pick, hasSpark, sparkKeys, enqueueSpark, move }) => {
      if (p.entry !== c) return
      const original = pick(
        w.filter((x) => ch(x) && hasSpark(x)),
        true,
        '复制闪光',
      )
      if (!original) return
      const keys = sparkKeys(original)
      const labels = keys.map((k, i) => i + 1 + ' ' + (definition(k)?.text ?? k))
      const chosen = keys[labels.indexOf(pick(labels, false, '选择复制的闪光能力')!)]
      move(p, c, 'rebirth')
      if (p.rebirth.includes(c)) enqueueSpark(p, c, original, chosen)
    },
    0,
    true,
  ), // T22
  nextEntry: skill('将主战牌送入休息室，下次进入主战位的角色本回合 ATK +1', ({ p, e, move }) => {
    if (!e) throw Error('缺少主战牌')
    move(p, e, 'waiting', false, false)
    p.next = (p.next ?? 0) + 1
  }), // T23
  extra: { event: 'continuous', text: '己方闪光额外发动一次' }, // T30
  defenseFour: flash('本回合 DEF +4', effects.buff(0, 4)), // T31
  firstAttack: { event: 'continuous', text: '自身首次攻击期间 ATK +4' }, // T32
  drawLevel: flash('抽一张牌', effects.draw(), 3), // T33 T53
  removeFour: flash('移除一名对方成员', removeMember, 4), // T34
  boost: { event: 'continuous', text: '己方主战角色 ATK +1' }, // T37
  deploy: flash(
    '可将一名手牌角色放入成员区',
    ({ p, h, pick, place }) => place(p, pick(h.filter(ch), true)),
    0,
    true,
  ), // T39
  handBoost: auto('fromHand', '从手牌登场时本回合 ATK +3', ({ p, c, buff }) => {
    if (p.entry === c) buff(c, 3)
  }), // T40
  chargeLevel: flash('牌顶一张横置充能', effects.charge(1), 4), // T41
  readyFour: flash('本回合下次攻击时重置一名友方成员', delay, 4), // T42
  readyFive: flash('本回合下次攻击时重置一名友方成员', delay, 5),
  readyAll: auto(
    'battleStart',
    '重置回合玩家的全部成员',
    ({ P, eligible }) => {
      for (const member of mem(P)) if (eligible(member)) member.rest = false
    },
    4,
  ),
  readyMember: auto('attackDelay', '重置一名友方成员', ({ own }) => {
    const target = own()
    if (target) target.rest = false
  }),
  attackTwo: flash('本回合 ATK +2', effects.buff(2)), // T43
  bottom: skill('将己方主战牌置于牌底', ({ p, e, pick, move }) => move(p, pick([e]), 'bottom'), 4, 'members'), // T44
  growthBlock: { event: 'response', text: '成长角色限定阻挡' }, // T45
  removeThree: flash('移除一名对方成员', removeMember, 3), // T47
  growthCancel: { event: 'response', text: '成长角色限定取消' }, // T48
  toEmpty: auto(
    'fromHand',
    '可将自身放入空席',
    ({ p, c, optionalSlot }) => {
      if (p.entry === c) optionalSlot(true)
    },
    4,
    true,
  ), // T49
  removeRest: flash('移除横置成员，本回合 +2/+1', sequence<Context>(removeRested, effects.buff(2, 1))), // T50
  removeRestThenBuff: flash(
    '移除横置成员，如果这样做了，本回合 +2/+1',
    after<Context>(removeRested, 'all', effects.buff(2, 1)),
  ),
  supportOne: auto('support', '本次攻击 ATK +1', ({ ref }) => hit(ref, 1)), // T52
  readyEnergy: flash(
    '重置一张伙伴或能量',
    ({ p, ask, eligible }) => {
      const x = ask(
        p,
        '重置伙伴或能量',
        p.energy.filter((x) => eligible(x)),
        false,
        false,
        '',
        null,
        true,
      )
      if (x) x.rest = false
    },
    3,
  ), // T55
  blockDefense: auto('block', '主战角色本回合 DEF +2', ({ e, pick, buff }) => buff(pick([e]), 0, 2), 3), // T56
  blockEnergy: auto(
    'block',
    '阻挡后自身横置充能',
    ({ p, c, w, move }) => {
      if (w.includes(c)) move(p, c, 'energy', true)
    },
    3,
  ), // T57
  bottomSupport: auto(
    'support',
    '可回牌底使被支援角色 ATK +2',
    ({ p, c, ref, yes, move }) => {
      if (p.members.includes(c) && yes(p, '回牌底加攻？') && move(p, c, 'bottom')) hit(ref, 2)
    },
    0,
    true,
  ), // T58
  restEnemy: flash(
    '横置一名对方成员，本回合 DEF +2',
    sequence<Context>(
      ({ enemy }) => {
        const x = enemy()
        if (x) x.rest = true
      },
      effects.buff(0, 2),
    ),
    5,
  ), // T59
  clearDamage: auto('block', '清除已受伤害', ({ p, ref }) => {
    if (p.entry === ref) p.damage = 0
  }), // T60
  revealThree: flash('公开两张，可登场一名角色，其余进休息室', revealTwo, 3), // T62
  memberDefense: { event: 'continuous', text: '己方主战角色 DEF +1', level: 5 }, // T63
  revealFive: flash('公开两张，可登场一名角色，其余进休息室', revealTwo, 5), // T65
  paySupport: auto(
    'support',
    '可支付二能量使被支援角色 ATK +2',
    ({ pay, ref }) => {
      if (pay(2)) hit(ref, 2)
    },
    3,
    true,
  ), // T67
  cancelEnergy: auto('cancel', '取消后从休息室横置充能', ({ p, w, move, pick }) =>
    move(p, pick(w), 'energy', true),
  ), // T68
  entryBoost: skill('己方主战角色本回合 ATK +2', ({ pick, e, buff }) => buff(pick([e]), 2), 1), // T69
  setOnBlock: auto(
    'block',
    '可设置无闪光的 Rebirth',
    ({ p, w, hasSpark, pick, move }) =>
      move(
        p,
        pick(
          w.filter((x) => re(x) && !hasSpark(x)),
          true,
        ),
        'rebirth',
      ),
    7,
    true,
  ), // T70
  exchange: flash(
    '弃成员和手牌各一张，自身回手',
    ({ p, h, c, eligible, pickCost, discard, move }) => {
      const hand = h.filter((x) => eligible(x, 'handCost'))
      if (!hand.length || p.entry !== c) return
      const m = pickCost(
        mem(p).filter((x) => eligible(x, 'memberCost')),
        true,
      )
      if (!m) return
      const card = pickCost(hand)
      if (!card) return
      discard(m)
      discard(card)
      move(p, c, 'hand')
    },
    6,
    true,
  ), // T71
  discardSet: flash(
    '弃一张手牌，设置休息室的 Rebirth',
    ({ p, h, w, eligible, discard, pick, pickCost, move }) => {
      if (
        discard(
          pickCost(
            h.filter((x) => eligible(x, 'handCost')),
            true,
          ),
        )
      )
        move(p, pick(w.filter(re)), 'rebirth')
    },
    3,
    true,
  ), // T72
  bottomDraw: auto(
    'support',
    '可回牌底抽一张',
    ({ p, c, move, yes, draw }) => {
      if (p.members.includes(c) && yes(p, '回牌底抽一张？') && move(p, c, 'bottom')) draw(p)
    },
    0,
    true,
  ), // T73
} satisfies Record<string, Definition>
export type Template = keyof typeof definitions
// VA keeps its own trigger checks, prompts and replay keys.
export function sparkStep(key: Template): Step<Context> {
  const rule: Definition = definitions[key]
  if (rule.event !== 'spark' || !rule.step || rule.level || rule.direct)
    throw Error('需要独立处理触发条件的模板 ' + key)
  return rule.step
}
export const templatePrograms = new EffectRegistry<Context>()
for (const [key, def] of Object.entries<Definition>(definitions))
  if (def.step) templatePrograms.register(key, def.step)
export function definition(key: string): Definition | undefined {
  return Object.hasOwn(definitions, key) ? definitions[key as Template] : undefined
}
export interface Binding {
  printed: Pick<Piece, 'attack' | 'defense'>
  attributes?: readonly string[] | null
  filters?: Partial<Record<Template, Partial<Record<CardRole, CardFilter>>>>
  templates: readonly Template[]
  growth?: boolean
  blocker?: boolean
  cancel?: 'characterSpark' | 'sparkOrCancel'
}
export type Book = ReadonlyMap<string, Binding>
export const unbound: Book = new Map()
export function binding(book: Book, c: Maybe) {
  return c && !c.mask && !c.thBlank ? book.get(c.id) : undefined
}
// The original ability supplies the restrictions. Each candidate supplies its own traits.
export function eligibility(book: Book, original: Piece, key: string): Eligible {
  const filters = definition(key) && binding(book, original)?.filters?.[key as Template]
  return (card, role = 'target') => {
    const filter = filters?.[role]
    return !filter || matchesCard(card, filter, binding(book, card)?.attributes)
  }
}
export function matches(book: Book, c: Maybe, event: Event) {
  return binding(book, c)?.templates.filter((k) => definitions[k].event === event) ?? []
}
export function templateActions(book: Book, g: Game, p: Side) {
  const actions: Action[] = []
  for (const c of [...p.rebirth, ...mem(p)]) {
    for (const key of matches(book, c, 'skill')) {
      const { zone, cost, text } = definition(key)!
      if (
        c.used === g.turn ||
        !zone ||
        !p[zone].includes(c) ||
        (key === 'nextEntry' && !p.entry) ||
        (cost ?? 0) > p.energy.filter((x) => !x.rest).length
      )
        continue
      actions.push({
        kind: 'skill',
        zone,
        source: c.key,
        cost,
        label: '发动 ' + c.name,
        ability: { id: c.id, name: c.name, text, optional: true },
      })
    }
  }
  return actions
}
export function templateAuras(book: Book, g: Game, p: Side) {
  const out: { source: Piece; aura: { attack: number; defense: number } }[] = []
  const add = (source: Piece, attack = 0, defense = 0) => out.push({ source, aura: { attack, defense } })
  const e = p.entry
  if (
    ch(e) &&
    g.fight &&
    e.attacks === 1 &&
    (g.pending?.base.actor ?? g.actor) === p.seat &&
    matches(book, e, 'continuous').includes('firstAttack')
  )
    add(e, 4)
  for (const r of p.rebirth)
    for (const key of matches(book, r, 'continuous')) {
      if (key === 'boost' && e && eligibility(book, r, key)(e)) add(r, 1)
      if (key === 'extra') add(r)
    }
  if (e && lv(p) >= 5)
    for (const m of mem(p))
      if (
        matches(book, m, 'continuous').includes('memberDefense') &&
        eligibility(book, m, 'memberDefense')(e)
      )
        add(m, 0, 1)
  return out
}
