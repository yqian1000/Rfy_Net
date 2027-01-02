import { djHas } from './dj-catalog.ts'
import { named } from './effect-selectors.ts'
export interface Definition {
  initial?: boolean
  id: string
  name: string
  type: string
  cost: number
  attack: number
  defense: number
}
export interface Piece extends Definition {
  thHandTurn?: number
  thBlank?: boolean
  thNoName?: boolean
  thIgnore?: boolean
  thCombo?: boolean
  thFlip?: boolean
  thSupport?: boolean
  thRevive?: 'attack' | 'any'
  partnerAttack?: boolean
  key: number
  readyOnAttack?: number
  rest?: boolean
  mask?: [number, number, number]
  used?: number
  plus?: number
  def?: number
  hit?: number
  fixed?: number
  solo?: boolean
  shield?: 'char' | 'all'
  freeze?: number
  next?: boolean
  noBlock?: boolean
  noPA?: boolean
  djBanNext?: boolean
  later?: 'band' | 'drop' | 'return'
  blocks?: number
  attacks?: number
  souls?: Piece[]
}
export interface Side {
  thLock?: boolean
  thSilence?: boolean
  misuzu?: number
  sets?: number
  ban?: boolean
  next?: number
  souls?: Piece[]
  seat: number
  deck: Piece[]
  hand: Piece[]
  members: (Piece | null)[]
  entry: Piece | null
  energy: Piece[]
  waiting: Piece[]
  retire: Piece[]
  rebirth: Piece[]
  damage: number
}
export interface Candidate {
  energySide?: number
  energySlot?: number
  responseText?: string
  grantedBy?: StandbyEffect
  native?: boolean
  rest?: boolean
  field?: boolean
  mask?: boolean
  name?: string
  type?: string
  hidden?: boolean
  id?: string
  key?: number
  zone?: string
}
export interface StandbyEffect {
  id: string
  name: string
  text: string
  location: string
  skip?: number
}
export interface Action {
  origin?: StandbyEffect
  standby?: StandbyEffect
  batch?: number
  exact?: boolean
  loopMax?: number
  loopCount?: number
  selection?: number[]
  kind: string
  index?: number
  card?: number | null
  partner?: number | null
  slot?: number
  cost?: number
  candidate?: Candidate | null
  zone?: 'retire' | 'entry' | 'members' | 'waiting' | 'hand' | 'rebirth'
  source?: number
  label?: string
  response?: string
  ability?: {
    id: string
    name: string
    text: string
    optional: boolean
  } | null
}
export interface Game {
  id?: string
  players: Side[]
  standbyQueue?: boolean
  directChoices?: boolean
  va: boolean
  seed: number
  version: number
  phase: string
  turn: number
  actor: number
  first?: number
  events: { turn: number; seat: number; text: string }[]
  result: { winner: number; reason: string; doubleLoss?: true } | null
  supportKey?: number
  fight?: number
  djPartnerAttack?: boolean
  count?: number
  force?: boolean
  lastSkillTurn?: number
  pending?: {
    origin?: StandbyEffect
    previous?: Game
    standby?: StandbyEffect[]
    base: Game
    a: Action
    keys: number[]
    answers: (number | number[])[]
    loopMax?: number
    batch?: number
    exact?: boolean
    energyCost?: number
    prompts?: boolean
    fieldPrompts?: boolean
    preferPass?: boolean
    title: string
    labels: string[]
    candidates?: (Candidate | null)[]
    response?: string
    ability?: {
      id: string
      name: string
      text: string
      optional: boolean
    } | null
  }
}
export type Emit = (kind: string, target?: unknown, state?: Game) => void
import { supportsEffects } from './va-catalog.ts'
import { extras, resolve, continuousKeys } from './va.ts'
const partner = (c: Definition) => c.type === 'Partner'
const ready = (c: Piece | null) => c && !c.rest
const slots = [0, 1, 2]

// Serializable RNG state for repeatable matches, including refreshes.
function random(g: Pick<Game, 'seed'>) {
  g.seed = (g.seed + 0x6d2b79f5) >>> 0
  let x = Math.imul(g.seed ^ (g.seed >>> 15), g.seed | 1)
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}
export function shuffle<T>(g: Pick<Game, 'seed'>, cards: T[]) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random(g) * (i + 1))
    ;[cards[i], cards[j]] = [cards[j], cards[i]]
  }
}

export function createGame(decks: Definition[][], seed: number): Game {
  const players = decks.map((cards, seat) => {
    const all = cards.map(({ id, name, type, cost, attack, defense }, i) => ({
      id,
      name,
      type,
      cost,
      attack,
      defense,
      key: seat * 53 + i,
    }))
    const deck = all.filter((c) => !partner(c)),
      hand = all.filter(partner)
    const invalid = deck.find(
      (c) =>
        c.type !== 'Rebirth' &&
        (c.type !== 'Character' ||
          ![c.cost, c.attack, c.defense].every((n) => Number.isInteger(n) && n >= 0) ||
          !c.defense),
    )
    if (invalid) throw Error(invalid.id + ' 缺少有效的费用、ATK 或 DEF，请替换后再开始')
    if (deck.length !== 50 || hand.length !== 3 || !deck.some(starter))
      throw Error('需要 50 张主卡、3 张伙伴和至少一张费用 ≤ 2 的角色')
    return {
      seat,
      deck,
      hand,
      entry: null,
      members: [null, null, null],
      energy: [],
      rebirth: [],
      waiting: [],
      retire: [],
      damage: 0,
    }
  })
  const va = decks.every((cards) => cards.every(supportsEffects))
  return {
    players,
    va,
    ...(va ? { directChoices: true } : {}),
    seed,
    turn: 0,
    actor: 0,
    phase: 'opening',
    events: [],
    version: 0,
    result: null,
  }
}
function starter(c: Piece) {
  return c.type === 'Character' && c.cost <= 2
}

// Resolve from the paused position so older saves also get source labels.
function locatedCandidate(players: Side[], candidate: Candidate | null | undefined) {
  if (!candidate) return candidate
  if (candidate.hidden) {
    if (candidate.energySlot == null) return { hidden: true, zone: 'energy' }
    const { energySide, energySlot, rest } = candidate
    return { hidden: true, zone: 'energy', energySide, energySlot, rest }
  }
  const matches = (c: Piece | null) => c?.key === candidate.key
  for (const p of players) {
    if (matches(p.entry)) return { ...candidate, zone: 'entry' }
    if (p.entry?.souls?.some(matches)) return { ...candidate, zone: 'souls' }
    for (const zone of ['members', 'hand', 'waiting', 'retire', 'rebirth', 'energy', 'deck'] as const) {
      if (p[zone].some(matches)) return { ...candidate, zone }
    }
  }
  return candidate
}

export function choices(g: Game): Action[] {
  if (g.result) return []
  if (g.pending) {
    const actions: Action[] = g.pending.labels.map((label, index) => ({
      kind: 'answer',
      ...(g.pending!.loopMax ? { loopMax: g.pending!.loopMax } : {}),
      ...(g.pending!.batch ? { batch: g.pending!.batch, exact: g.pending!.exact } : {}),
      ...(index === 0 && g.pending!.energyCost ? { cost: g.pending!.energyCost } : {}),
      index,
      label,
      ...(/^成员 [123]$/.test(label) ? { slot: Number(label.at(-1)) - 1 } : {}),
      candidate: locatedCandidate(g.players, g.pending!.candidates?.[index]),
      response: g.pending!.response,
      origin: g.pending!.origin,
      ability: g.pending!.ability,
      standby: g.pending!.standby?.[index],
    }))
    if (g.pending.previous && g.pending.candidates?.some(Boolean))
      actions.push({ kind: 'back', label: '取消' })
    return actions
  }
  const p = g.players[g.actor],
    partners = p.hand.filter(partner)
  switch (g.phase) {
    case 'opening':
      return p.deck
        .filter(starter)
        .filter((c, i, a) => a.findIndex((x) => x.id === c.id) === i)
        .map((c) => ({ kind: 'open', card: c.key }))
    case 'bonus':
      return partners.map((c) => ({ kind: 'bonus', card: c.key }))
    case 'energy':
      return [null, ...partners].flatMap((a) =>
        [null, ...p.hand.filter((c) => !partner(c))].map((b) => ({
          kind: 'charge',
          partner: a?.key ?? null,
          card: b?.key ?? null,
        })),
      )
    case 'main': {
      const actions: Action[] = [{ kind: 'battle' }, ...(g.va ? extras(g, p) : [])]
      const available = p.energy.filter(ready).length
      for (const c of p.hand) {
        if (c.type === 'Rebirth' && !p.thLock) actions.push({ kind: 'set', card: c.key })
        if (c.type === 'Character' && c.cost <= available)
          for (const slot of [-1, ...slots]) actions.push({ kind: 'play', card: c.key, slot, cost: c.cost })
      }
      if (p.entry!.cost <= available)
        for (const slot of slots)
          if (!p.members[slot]) actions.push({ kind: 'move', slot, cost: p.entry!.cost })
      return actions
    }
    case 'attack': {
      const actions: Action[] = [{ kind: 'end' }, ...(g.va ? extras(g, p) : [])]
      const pa = p.energy.filter((c) => partner(c) && ready(c)).length >= 3
      for (const slot of slots)
        if (ready(p.members[slot])) {
          actions.push({ kind: 'attack', slot })
          if (pa && (!djHas(p.entry, 'flan') || named(p.members[slot], 'レミリア')))
            actions.push({ kind: 'pa', slot, cost: 3 })
        }
      return actions
    }
    default:
      return []
  }
}

function log(g: Game, p: Side, text: string) {
  g.events.push({ turn: g.turn, seat: p.seat, text })
}
function lose(g: Game, p: Side, reason: string) {
  g.result = { winner: 1 - p.seat, reason }
  g.phase = 'finished'
  log(g, p, reason)
}
function take(cards: Piece[], key: number | null | undefined) {
  const i = cards.findIndex((c) => c.key === key)
  if (i < 0) throw Error('找不到卡片')
  return cards.splice(i, 1)[0]
}
function top(g: Game, p: Side) {
  const card = p.deck.pop()!
  if (!p.deck.length) {
    if (!p.waiting.length) lose(g, p, '牌库与休息室均为空')
    else {
      p.deck = p.waiting.splice(0)
      shuffle(g, p.deck)
      log(g, p, '休息室洗回牌库')
    }
  }
  return card
}
function refill(g: Game, p: Side, emit: Emit | undefined) {
  while (!p.entry && !g.result) {
    const c = top(g, p)
    p.entry = c
    emit?.('reveal', p.seat)
    if (c.type === 'Rebirth') {
      p.rebirth.push(c)
      p.entry = null
      emit?.('set')
    }
    log(g, p, (c.type === 'Rebirth' ? '设置 ' : '补入 Entry · ') + c.name)
  }
  if (!g.result && p.retire.length >= 7) lose(g, p, '退场达到 7 张')
}
function start(g: Game, emit: Emit | undefined) {
  const p = g.players[g.actor]
  g.turn++
  g.phase = 'standby'
  emit?.('turn')
  for (const c of [...p.energy, ...p.members]) if (c) c.rest = false
  log(g, p, '待机 · 竖置并抽 1 张')
  p.hand.push(top(g, p))
  emit?.('draw')
  if (!g.result) g.phase = 'energy'
}
function end(g: Game, p: Side, emit: Emit | undefined) {
  g.phase = 'end'
  emit?.('phase')
  for (const player of g.players) player.damage = 0
  p.waiting.push(...p.rebirth.splice(0))
  log(g, p, '结束回合')
  emit?.('cleanup')
  g.actor = 1 - g.actor
  start(g, emit)
}
function paymentCards(p: Side, a: Action, keys: number[] | undefined) {
  const { kind, cost = 0 } = a
  const available = p.energy.filter((c) => ready(c) && (kind !== 'pa' || partner(c)))
  if (keys === undefined)
    return available.sort((a, b) => Number(partner(a)) - Number(partner(b))).slice(0, cost)
  if (!Array.isArray(keys) || keys.length !== cost || new Set(keys).size !== cost)
    throw Error('请选择恰好 ' + cost + ' 张不同的能量或伙伴')
  const cards = available.filter((c) => keys.includes(c.key))
  if (cards.length !== cost) throw Error('只能使用自己能量区内的竖置卡片')
  return cards
}
function attack(g: Game, p: Side, a: Action, emit: Emit | undefined) {
  const d = g.players[1 - p.seat],
    pa = a.kind === 'pa'
  p.members[a.slot!]!.rest = true
  // No card abilities: block step passes without a response.
  d.damage += p.entry!.attack
  log(
    g,
    p,
    '成员 ' +
      (a.slot! + 1) +
      ' 支援 · ' +
      (pa ? '伙伴攻击' : '攻击 ' + p.entry!.attack + ' 点') +
      ' → ' +
      d.entry!.name,
  )
  emit?.(a.kind, a.slot)
  if (pa || d.damage >= d.entry!.defense) {
    d.retire.push(d.entry!)
    log(g, d, d.entry!.name + ' 退场 · ' + d.retire.length + '/7')
    d.entry = null
    d.damage = 0
    emit?.('retire')
    refill(g, d, emit)
  }
}

// Conceding is independent of the current phase and active player.
export function concede(g: Game, seat: number, version: number) {
  if (g.result || g.version !== version || ![0, 1].includes(seat)) throw Error('对局状态已变更')
  g.version++
  lose(g, g.players[seat], '认输')
}

// Only indices from the current server-generated action list are accepted.
export function act(
  g: Game,
  seat: number,
  version: number,
  index: number,
  emit?: Emit,
  payment?: number[],
  selection?: number[],
  loopCount?: number,
) {
  if (g.result || seat !== g.actor || g.version !== version || !Number.isInteger(index))
    throw Error('对局状态已变更')
  const a = choices(g)[index]
  if (!a) throw Error('操作无效')
  if (a.loopMax !== undefined) {
    const min = g.pending?.title === '声明复制循环次数' ? 1 : 0
    const count = loopCount ?? (min === 1 ? 1 : a.loopMax)
    if (!Number.isSafeInteger(count) || count < min || count > a.loopMax) throw Error('无效循环次数')
    a.loopCount = count
  } else if (loopCount !== undefined) throw Error('此操作不接受循环次数')
  const p = g.players[seat]
  if (payment !== undefined && a.cost === undefined) throw Error('此操作无需支付能量')
  if (selection !== undefined) {
    if (
      !a.batch ||
      !Array.isArray(selection) ||
      selection[0] !== index ||
      selection.length > a.batch ||
      new Set(selection).size !== selection.length ||
      selection.some((i) => !Number.isInteger(i) || !g.pending?.candidates?.[i]) ||
      (g.pending!.exact && selection.length !== a.batch)
    )
      throw Error('无效多选')
    a.selection = selection
  }
  const paid = a.cost === undefined ? [] : paymentCards(p, a, payment)
  if (a.kind === 'back' && g.pending?.previous) {
    const prior = g.pending.previous
    for (const key of Object.keys(g)) Reflect.deleteProperty(g, key)
    Object.assign(g, prior, { version: version + 1 })
    return
  }
  if (g.va && !['open', 'bonus'].includes(a.kind)) return resolve(g, a, paid, emit, { top, lose, shuffle })
  g.version++
  for (const c of paid) c.rest = true
  switch (a.kind) {
    case 'open':
      p.entry = take(p.deck, a.card)
      if (!seat) {
        g.actor = 1
        break
      }
      for (const player of g.players) shuffle(g, player.deck)
      g.first = Math.floor(random(g) * 2)
      g.actor = 1 - g.first
      g.phase = 'bonus'
      log(g, g.players[g.first], '先攻')
      emit?.('openingOrder')
      break
    case 'bonus':
      p.energy.push(take(p.hand, a.card))
      emit?.('charge')
      // Older saves at the bonus prompt already received the opening hand.
      if (g.players.every((player) => player.deck.length === 49)) {
        for (const player of g.players) player.hand.push(...player.deck.splice(-3))
        emit?.('openingDraw')
      }
      g.actor = g.first!
      g.phase = 'intro'
      emit?.('openingReveal')
      start(g, emit)
      break
    case 'charge':
      if (a.partner !== null) p.energy.push(take(p.hand, a.partner))
      if (a.card !== null) p.energy.push(take(p.hand, a.card))
      log(g, p, '充能 ' + [a.partner, a.card].filter((key) => key !== null).length + ' 张')
      emit?.('charge')
      g.phase = 'main'
      break
    case 'set': {
      const c = take(p.hand, a.card)
      p.rebirth.push(c)
      log(g, p, '设置 ' + c.name + ' · 抽 1 张')
      emit?.('set')
      p.hand.push(top(g, p))
      break
    }
    case 'play': {
      const c = take(p.hand, a.card),
        old = a.slot! < 0 ? p.entry : p.members[a.slot!]
      if (old) p.waiting.push(old)
      if (a.slot! < 0) p.entry = c
      else p.members[a.slot!] = c
      log(g, p, c.name + ' 登场 · ' + (a.slot! < 0 ? 'Entry' : '成员 ' + (a.slot! + 1)))
      break
    }
    case 'move':
      p.members[a.slot!] = p.entry
      log(g, p, p.entry!.name + ' 移至成员 ' + (a.slot! + 1))
      p.entry = null
      emit?.('move')
      refill(g, p, emit)
      break
    case 'battle':
      g.phase = 'attack'
      if (g.turn === 1) {
        emit?.('phase')
        end(g, p, emit)
      }
      break
    case 'attack':
    case 'pa':
      attack(g, p, a, emit)
      break
    case 'end':
      end(g, p, emit)
      break
  }
  if (a.kind !== 'open' || seat === 1) emit?.('step')
}

export function bot(g: Game) {
  const list = choices(g).filter((a) => a.kind !== 'back'),
    p = g.players[g.actor]
  const find = (kind: string) => list.find((a) => a.kind === kind)
  let action = list[0]
  if (g.pending?.title.includes('复制对方退场区的闪光')) {
    const index = list.findIndex((a) => a.candidate?.id && !a.candidate.id.startsWith('TH/002B-058'))
    return index >= 0 ? index : list.length - 1
  }
  if (g.pending) return g.pending.preferPass ? list.length - 1 : 0
  if (g.phase === 'energy') {
    action =
      list.find((a) => a.partner !== null && a.card !== null) ??
      list.find((a) => a.partner !== null || a.card !== null) ??
      action
  } else if (g.phase === 'main') {
    const skill = g.va && g.lastSkillTurn !== g.turn ? find('skill') : undefined
    action =
      find('set') ??
      skill ??
      find('move') ??
      list.find((a) => a.kind === 'play' && a.slot! >= 0 && !p.members[a.slot!]) ??
      action
  } else if (g.phase === 'attack') {
    const d = g.players[1 - g.actor]
    const lethal = p.entry!.attack + d.damage >= d.entry!.defense
    action = (!lethal && find('pa')) || find('attack') || action
  }
  return list.indexOf(action)
}

type Projection = ReturnType<typeof projectSeat>
export function view(g: Game, seat: number, frame?: false): Extract<Projection, { actions: Action[] }>
export function view(g: Game, seat: number, frame: true): Extract<Projection, { actions: undefined }>
export function view(g: Game, seat: number, frame: boolean): Projection
export function view(g: Game, seat: number, frame = false) {
  return projectSeat(g, seat, frame)
}
function projectSeat(g: Game, seat: number, frame = false) {
  const { phase, version, turn, actor, first, result } = g
  const players = g.players.map((p) => {
    const own = p.seat === seat
    const visible = <T extends Piece | null>(x: T): T =>
      x?.mask && x.id.startsWith('TH/') ? { ...x, id: '' } : x
    return {
      ...p,
      continuous: g.va ? continuousKeys(g, p) : [],
      deck: p.deck.length,
      hand: own ? p.hand : p.hand.length,
      entry: phase === 'bonus' || (!own && phase === 'opening') ? null : visible(p.entry),
      members: p.members.map(visible),
      rebirth: p.rebirth.map(visible),
      energy: [...p.energy]
        .sort((a, b) => Number(partner(b)) - Number(partner(a)))
        .map((c) => (partner(c) ? c : own ? { ...c, covered: true } : { rest: !!c.rest })),
    }
  })
  if (frame)
    return structuredClone({
      phase,
      turn,
      actor,
      first,
      players,
      events: g.events.slice(-40),
      result,
      actions: undefined,
      starters: undefined,
    })
  return {
    phase,
    version,
    turn,
    actor,
    first,
    result,
    players,
    events: g.events.slice(-40),
    va: !!g.va,
    prompt: actor === seat && !result ? g.pending?.title : undefined,
    actions: actor === seat ? choices(g) : [],
    starters: phase === 'opening' ? g.players[seat].deck.filter(starter) : [],
  }
}
