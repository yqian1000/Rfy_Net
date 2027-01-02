import type { Game, Side, Piece, Emit, Action } from './game.ts'
import type { Eligible } from './effect-selectors.ts'
export type Maybe = Piece | null | undefined
export type Trigger = [Side, Piece, string, (Piece | number | null)?, Piece?]
export type Destination = 'deck' | 'entry' | 'energy' | 'hand' | 'waiting' | 'retire' | 'rebirth' | 'bottom'
// Replay a single command from its pre-action snapshot with validated choices.
const pause = Symbol()
export const finished = Symbol()
export function beginCommand(g: Game, action: Action, paid: Piece[], emit?: Emit) {
  const base = g.pending?.base ?? structuredClone(g),
    answers = g.pending
      ? [
          ...g.pending.answers,
          action.loopCount ?? action.selection ?? (action.cost ? paid.map((x) => x.key) : action.index!),
        ]
      : []
  const a = g.pending?.a ?? action,
    keys = g.pending?.keys ?? paid.map((c) => c.key)
  const s = structuredClone(base),
    turn = s.actor,
    P = s.players[turn],
    D = s.players[1 - turn],
    queue: Trigger[] = []
  const prompts = !g.pending || g.pending.prompts === true
  const fieldPrompts = !g.pending || g.pending.fieldPrompts === true

  // Only the first optional target commits a direct ability. Replaying a saved
  // command walks the same choices and suppresses previously emitted frames.
  let pendingStart: (() => void) | undefined
  function onChoice(start: () => void, run: () => void) {
    pendingStart = start
    try {
      run()
    } finally {
      pendingStart = undefined
    }
  }
  const context: {
    origin?: Action['origin']
    response?: (card: Piece) => Pick<import('./game.ts').Candidate, 'responseText' | 'grantedBy' | 'native'>
  } = {}
  let cursor = 0
  function frame(kind: string, target?: unknown) {
    if (cursor === answers.length) emit?.(kind, target, s)
  }
  const other = (p: Side) => s.players[1 - p.seat],
    log = (p: Side, text: string) => s.events.push({ seat: p.seat, turn: s.turn, text })
  function ask<T extends Piece | string>(
    p: Side,
    title: string,
    options: T[],
    optional = false,
    preferPass = false,
    response = '',
    ability: Action['ability'] = null,
    hideEnergy = false,
    batch?: { count: number; items: T[]; exact: boolean },
    energyCost?: number,
    force = false,
    loopMax?: number,
    standby?: NonNullable<Game['pending']>['standby'],
  ): T | undefined {
    if (!options.length) return
    if (
      !force &&
      !ability &&
      !optional &&
      options.length === 1 &&
      (typeof options[0] === 'string' ||
        (!fieldPrompts &&
          s.players.some((u) => u.entry === options[0] || u.members.some((m) => m === options[0]))))
    )
      return options[0]
    const labels = options.map((x) => {
      if (typeof x === 'string') return x
      const zone = (hideEnergy ? p : other(p)).energy
      if (zone.includes(x) && x.type !== 'Partner')
        return (
          (hideEnergy ? '己方盖放能量 ' : '对方盖放能量 ') +
          (zone.filter((c) => c.type === 'Character' || c.type === 'Rebirth').indexOf(x) + 1)
        )
      const slot = p.members.indexOf(x)
      const opposite = other(p).members.indexOf(x)
      const location =
        slot >= 0 ? '我方成员 ' + (slot + 1) : opposite >= 0 ? '对方成员 ' + (opposite + 1) : ''
      return location + ' ' + x.name + ' #' + x.key
    })
    if (optional) labels.push(ability ? '不发动' : '跳过')
    if (cursor === answers.length) {
      const candidates = options.map((x) => {
        if (typeof x === 'string') return null
        const concealed = (hideEnergy ? p : other(p)).energy
        if (concealed.includes(x) && x.type !== 'Partner')
          return {
            hidden: true,
            energySide: hideEnergy ? 0 : 1,
            energySlot: concealed.filter((c) => c.type !== 'Partner').indexOf(x),
            rest: !!x.rest,
          }
        const field = s.players.some((u) => u.entry === x || u.members.includes(x))
        return {
          ...(response ? context.response?.(x) : {}),
          key: x.key,
          id: x.mask && x.id.startsWith('TH/') ? '' : x.id,
          name: x.name,
          type: x.type,
          rest: field || s.players.some((u) => u.energy.includes(x)) ? !!x.rest : undefined,
          field,
          mask: !!x.mask,
        }
      })
      // Only reopen this seat's decision before a reveal, draw or other player response.
      const prior = g.pending?.standby ? g : g.pending?.previous
      const reversible =
        prior &&
        !response &&
        !standby &&
        g.actor === p.seat &&
        g.standbyQueue &&
        !g.pending?.response &&
        s.seed === g.seed &&
        s.players.every((u, i) => {
          const old = g.players[i]
          return (
            u.deck.length === old.deck.length &&
            u.hand.length === old.hand.length &&
            u.deck.every((x, j) => x.key === old.deck[j].key) &&
            u.hand.every((x, j) => x.key === old.hand[j].key)
          )
        }) &&
        options.every(
          (x) =>
            typeof x === 'string' ||
            (!p.deck.includes(x) && !other(p).deck.includes(x) && !other(p).hand.includes(x)),
        )
      s.pending = {
        previous: reversible ? structuredClone(prior) : undefined,
        origin: !response && candidates.some(Boolean) ? context.origin : undefined,
        base,
        a,
        keys,
        answers,
        loopMax,
        standby,
        batch: batch?.count,
        exact: batch?.exact,
        energyCost,
        title,
        labels,
        preferPass,
        candidates,
        response,
        ability,
        prompts,
        fieldPrompts,
      }
      s.actor = p.seat
      throw pause
    }

    const answer = answers[cursor++]
    if (loopMax !== undefined) return String(answer) as T
    if (Array.isArray(answer) && batch) batch.items.push(...answer.map((i) => options[i]))
    if (energyCost && answer === 0)
      for (const card of p.energy.filter((x) => !x.rest).slice(0, energyCost)) card.rest = true
    if (Array.isArray(answer) && energyCost)
      for (const card of p.energy) if (answer.includes(card.key)) card.rest = true
    const selected = options[Array.isArray(answer) ? (energyCost ? 0 : answer[0]) : answer]
    if (optional && selected !== undefined && pendingStart) {
      const start = pendingStart
      pendingStart = undefined
      start()
    }
    return selected
  }
  function execute(command: () => void, refresh: (g: Game) => void) {
    try {
      command()
    } catch (err) {
      if (err !== pause && err !== finished) throw err
    }
    refresh(s)
    s.version = g.version + 1
    for (const key of Object.keys(g)) Reflect.deleteProperty(g, key)
    Object.assign(g, s)
    emit?.('step')
  }
  return {
    context,
    onChoice,
    s,
    P,
    D,
    a,
    keys,
    ask,
    queue,
    prompts,
    frame,
    other,
    log,
    execute,
  }
}
export type Session = ReturnType<typeof beginCommand>
export function nextTrigger(
  queue: Trigger[],
  P: Side,
  D: Side,
  ask: Session['ask'],
  effectLine: (c: Piece, k: string) => string | undefined,
  force = false,
) {
  const p = queue.some((t) => t[0] === P) ? P : D,
    l = queue.filter((t) => t[0] === p)
  const labels = l.map(
    ([, c, k, , original = c], i) => i + 1 + ' ' + c.name + ' ' + (effectLine(original, k) || k),
  )
  const item =
    l[
      labels.indexOf(
        ask(p, '选择先结算的能力', labels, false, false, '', null, false, undefined, undefined, force)!,
      )
    ]
  queue.splice(queue.indexOf(item), 1)
  return item
}

export type Step<C> = (context: C) => unknown

// Independent clauses continue after a short result. Pauses, game end and errors propagate.
export function sequence<C>(...steps: Step<C>[]): Step<C> {
  return (ctx) => {
    for (const step of steps) step(ctx)
  }
}

// Registry entries contain code only. Suspensions persist the command and answers, never closures.
export class EffectRegistry<C> {
  private readonly programs = new Map<string, Step<C>>()
  register(keys: string, ...steps: Step<C>[]) {
    if (!steps.length) throw Error('空效果')
    const ids = keys.split(' ')
    if (new Set(ids).size !== ids.length || ids.some((id) => !id || this.programs.has(id)))
      throw Error('重复或无效能力 ' + keys)
    const program = sequence(...steps)
    for (const id of ids) this.programs.set(id, program)
  }
  has(key: string) {
    return this.programs.has(key)
  }
  resolve(key: string, context: C) {
    const program = this.programs.get(key)
    if (!program) throw Error('未配置能力 ' + key)
    program(context)
  }
}

export function when<C>(condition: (ctx: C) => boolean, ...steps: Step<C>[]): Step<C> {
  const run = sequence(...steps)
  return (ctx) => {
    if (condition(ctx)) run(ctx)
  }
}

export interface StepResult {
  readonly requested: number
  readonly affected: number
}
type CountedStep<C> = (ctx: C) => StepResult

// Resolve the prerequisite exactly once per replay. Its result belongs only to
// this clause, so nested abilities and later independent steps cannot reuse it.
export function after<C>(
  prerequisite: CountedStep<C>,
  requirement: 'all' | 'any',
  ...dependent: Step<C>[]
): Step<C> {
  const run = sequence(...dependent)
  return (ctx) => {
    const { requested, affected } = prerequisite(ctx)
    if (affected > 0 && (requirement === 'any' || affected === requested)) run(ctx)
  }
}

function counted<C>(count: number | ((ctx: C) => number), applyOne: (ctx: C) => boolean): CountedStep<C> {
  return (ctx) => {
    const requested = typeof count === 'number' ? count : count(ctx)
    let affected = 0
    while (affected < requested && applyOne(ctx)) affected++
    return { requested, affected }
  }
}

export interface Operations {
  p: Side
  c: Piece
  draw: (player: Side, n?: number) => void
  topEnergy: (n: number, rest?: boolean) => void
  buff: (card: Maybe, attack: number, defense?: number) => void
  discard: (card: Maybe) => Maybe
  kill: (card: Maybe) => Maybe
  pick: <T extends Piece | string>(
    list: (T | null | undefined)[],
    optional?: boolean,
    title?: string,
  ) => T | undefined
  revive: (optional?: boolean) => boolean | undefined
}
type Amount = number | ((ctx: Operations) => number)
const value = (n: Amount, ctx: Operations) => (typeof n === 'number' ? n : n(ctx))
export const effects = {
  draw:
    (n = 1): Step<Operations> =>
    (ctx) =>
      ctx.draw(ctx.p, n),
  charge:
    (n: number): Step<Operations> =>
    (ctx) =>
      ctx.topEnergy(n),
  heal: (): Step<Operations> => (ctx) => ctx.discard(ctx.pick(ctx.p.retire)),
  buff:
    (
      attack: Amount,
      defense: Amount = 0,
      target: (ctx: Operations) => Maybe = (ctx) => ctx.c,
    ): Step<Operations> =>
    (ctx) =>
      ctx.buff(target(ctx), value(attack, ctx), value(defense, ctx)),
  revive:
    (optional = true): Step<Operations> =>
    (ctx) =>
      ctx.revive(optional),
  stand:
    (select: (ctx: Operations) => Maybe[]): Step<Operations> =>
    (ctx) => {
      for (const card of select(ctx)) if (card) card.rest = false
    },
  remove: <C extends Operations>(count: number | ((ctx: C) => number), select: (ctx: C) => Maybe) =>
    counted<C>(count, (ctx) => {
      const target = select(ctx)
      return !!target && !!ctx.kill(target)
    }),
  discardOne: <C extends Operations>(select: (ctx: C) => Maybe) =>
    counted<C>(1, (ctx) => {
      const target = select(ctx)
      return !!target && !!ctx.discard(target)
    }),
}

export interface Aura {
  attack: number
  defense: number
  firstAttack?: boolean
}
export function auraFor(table: ReadonlyMap<string, Aura>, id: string, game: Game) {
  const aura = table.get(id)
  if (aura && (!aura.firstAttack || game.fight === 1)) return aura
}

export interface Context
  extends Operations, Pick<Session, 's' | 'P' | 'D' | 'queue' | 'ask' | 'frame' | 'log'> {
  d: Side
  k: string
  ref: Maybe
  reference: Maybe | number
  w: Piece[]
  h: Piece[]
  e: Maybe
  r: number
  behind: boolean
  eligible: Eligible
  many: (list: Piece[], n: number, opt?: boolean, title?: string, exact?: boolean) => Piece[]
  removeEnemies: (n: number, board?: boolean) => void
  pickCost: (cards: Piece[], optional?: boolean) => Piece | undefined
  own: (optional?: boolean) => Maybe
  enemy: (optional?: boolean, list?: Maybe[]) => Maybe
  pay: (n: number) => boolean
  reveal: (player: Side, n: number) => Piece[]
  move: (
    player: Side,
    c: Maybe,
    zone: Destination,
    rest?: boolean,
    effect?: boolean,
    revealed?: boolean,
  ) => Maybe
  place: (player: Side, c: Maybe, empty?: boolean, rest?: boolean, slot?: number) => boolean | undefined
  remove: (player: Side, c: Maybe) => void
  targets: (player: Side, list: Maybe[], character?: boolean) => Piece[]
  yes: (player: Side, title: string) => boolean

  optionalSlot: (empty: boolean, rest?: boolean) => void
  hasSpark: (card: Piece) => boolean
  sparkKeys: (original: Piece) => string[]
  enqueueSpark: (p: Side, c: Piece, original?: Piece, key?: string, repeat?: number) => void
  millTop: () => void
  discardBoard?: (p: Side, cards: Piece[]) => void
  maskOnArrival?: (x: Piece, apply: () => void) => void
  exchangeMembers: (pairs: { old: Piece; next: Piece; slot: number }[], rest: boolean) => void
  mode?: string
  modes: string[]
  refresh: (game: Game) => void
}

type Hooks = Pick<
  Context,
  | 'eligible'
  | 'sparkKeys'
  | 'enqueueSpark'
  | 'hasSpark'
  | 'draw'
  | 'move'
  | 'place'
  | 'remove'
  | 'discardBoard'
  | 'maskOnArrival'
  | 'exchangeMembers'
  | 'targets'
  | 'yes'
  | 'refresh'
> & {
  top: (game: Game, player: Side) => Piece
}
export function createContext(
  session: Session,
  hooks: Hooks,
  p: Side,
  c: Piece,
  k: string,
  reference: Maybe | number,
  mode: string | undefined,
  modes: string[],
): Context {
  const { s, P, D, other, ask, log, queue, frame } = session
  const { draw, move, place, remove, targets, yes, refresh, top } = hooks
  const mem = (side: Side) => side.members.filter((card): card is Piece => !!card)
  const ch = (card: Piece) => card.type === 'Character'
  const ref = typeof reference === 'number' ? null : reference
  const d = other(p),
    w = p.waiting,
    h = p.hand,
    e = p.entry,
    r = p.retire.length,
    behind = r > d.retire.length
  const { eligible } = hooks
  const pick = <T extends Piece | string>(l: (T | null | undefined)[], opt = false, t = '选择目标') =>
    ask(
      p,
      c.name + ' · ' + t,
      l.filter((x): x is T => !!x && (typeof x === 'string' || eligible(x))),
      opt,
    )
  const many = (list: Piece[], n: number, opt = false, title = '选择目标', exact = !opt) => {
    const cards = list.filter((x) => eligible(x))
    const count = Math.min(cards.length, n)
    if (count <= 0) return []
    const items: Piece[] = []
    const first = ask(
      p,
      c.name + ' · ' + title,
      cards,
      opt,
      false,
      '',
      null,
      false,
      count > 1 ? { count, items, exact } : undefined,
    )
    if (!first || items.length) return items
    items.push(first)
    while (items.length < count) {
      const next = pick(
        cards.filter((x) => !items.includes(x)),
        !exact,
        title,
      )
      if (!next) break
      items.push(next)
    }
    return items
  }
  const removeEnemies = (n: number, board = false) => {
    const list = [...mem(d), ...(board && d.entry && ch(d.entry) ? [d.entry] : [])].filter((x) => eligible(x))
    const picked: Piece[] = []
    while (picked.length < n) {
      const available = targets(
        d,
        list.filter((x) => !picked.includes(x)),
        ch(c),
      )
      const selected = many(available, n - picked.length)
      if (!selected.length) break
      picked.push(...selected)
    }
    for (const card of picked) kill(card)
  }
  const pickCost = (cards: Piece[], optional = false) => ask(p, c.name + ' · 选择费用', cards, optional)
  const own = (opt = false) => pick(mem(p), opt),
    enemy = (opt = false, l: Maybe[] = mem(d)) =>
      ask(
        p,
        c.name + ' · 选择目标',
        targets(
          d,
          l.filter((x) => x && (x !== d.entry || ch(x)) && eligible(x)),
          ch(c),
        ),
        opt,
      )
  const discard = (x: Maybe) => move(p, x, 'waiting'),
    kill = (x: Maybe) => move(d, x, 'waiting'),
    revive = (opt = false) => place(p, pick(w.filter(ch), opt))
  const pay = (n: number) => {
    if (p.energy.filter((x) => !x.rest).length < n) return false
    return !!ask(p, c.name + ' · 支付能量？', ['支付'], true, false, '', null, false, undefined, n)
  }
  const reveal = (u: Side, n: number) => {
    const l = u.deck.slice(-n).reverse()
    log(u, '公开 ' + l.map((x) => x.name).join('、'))
    return l
  }
  const topEnergy = (n: number, rest = true) => {
    while (n--) {
      const x = top(s, p)
      move(p, x, 'energy', rest)
      if (s.result) throw finished
    }
  }
  return {
    s,
    P,
    D,
    p,
    d,
    c,
    k,
    ref,
    reference,
    w,
    h,
    e,
    r,
    behind,
    eligible,
    many,
    removeEnemies,
    pickCost,
    pick,
    own,
    enemy,
    discard,
    kill,
    revive,
    pay,
    reveal,
    discardBoard: hooks.discardBoard,
    maskOnArrival: hooks.maskOnArrival,
    exchangeMembers: hooks.exchangeMembers,
    millTop() {
      const x = top(s, p)
      move(p, x, 'waiting', false, false)
      if (s.result) throw finished
    },
    topEnergy,
    draw,
    buff,
    move,
    place,
    remove,
    targets,
    queue,
    ask,
    yes,
    frame,
    log,

    sparkKeys: hooks.sparkKeys,
    enqueueSpark: hooks.enqueueSpark,
    hasSpark: hooks.hasSpark,
    optionalSlot(empty, rest = false) {
      const slots = p.members.flatMap((m, i) => (empty && m ? [] : ['成员 ' + (i + 1)]))
      const selected = ask(p, c.name + ' · 选择成员位', slots, true)
      if (selected) place(p, c, empty, rest, Number(selected.slice(-1)) - 1)
    },
    mode,
    modes,
    refresh,
  }
}

export function buff(c: Maybe, a: number, d = 0) {
  if (c) {
    c.plus = (c.plus || 0) + a
    c.def = (c.def || 0) + d
  }
}

export function emitActivation(frame: Session['frame'], p: Side, c: Piece, original = c, text?: string) {
  const { key, id, name, type, cost, attack, defense } = c
  frame('activate', {
    seat: p.seat,
    key,
    id,
    name,
    type,
    cost,
    attack,
    defense,
    effectId: original.id,
    effectText: text,
    zone: p.waiting.includes(c) ? 'waiting' : p.hand.includes(c) ? 'hand' : 'board',
  })
}

interface Activation {
  notified?: boolean
  direct?: boolean
  once: boolean
  manual: boolean
  spark: boolean
  line?: string
  confirmed?: boolean
  info?: Action['ability']
  modes: string[]
}
export function resolveAbility(
  session: Session,
  programs: EffectRegistry<Context>,
  hooks: Hooks,
  trigger: Trigger,
  definition: Activation,
  cancel: (p: Side, c: Piece) => boolean,
) {
  const [p, c, k, reference, original = c] = trigger
  const { s, frame, ask, log, prompts } = session
  const { once, modes, manual, spark, line, info } = definition
  if (once && c.used === s.turn) return
  let mode: string | undefined
  // Manual skills are confirmed before payment. Legacy snapshots retain their answer order.
  if (!manual && !definition.direct && (!definition.confirmed || modes.length)) {
    if (prompts && info) {
      mode = ask(p, c.name, modes.length ? modes : ['发动'], info.optional, false, '', info)
      if (!mode) return
    } else if (once && !hooks.yes(p, '发动 ' + c.name + '？')) return
  }

  const start = () => {
    if (once) c.used = s.turn
    if (!definition.notified) emitActivation(frame, p, c, original, line)
    log(p, '发动 · ' + c.name)
  }
  const run = () => programs.resolve(k, createContext(session, hooks, p, c, k, reference, mode, modes))
  if (definition.direct) {
    if (spark && cancel(p, c)) return
    session.onChoice(start, run)
    return
  }
  start()
  if (spark && cancel(p, c)) return
  run()
}

export type AuraRule = (game: Game, owner: Side, source: Piece) => Aura | undefined
export type ContinuousRules = Record<'entry' | 'rebirth' | 'members', ReadonlyMap<string, AuraRule>>
export function collectAuras(
  game: Game,
  owner: Side,
  rules: ContinuousRules,
  identify: (c: Piece) => string,
) {
  const result: { source: Piece; aura: Aura }[] = []
  function visit(zone: keyof ContinuousRules, source: Maybe) {
    if (!source) return
    const aura = rules[zone].get(identify(source))?.(game, owner, source)
    if (aura) result.push({ source, aura })
  }
  if (owner.entry?.type === 'Character') {
    visit('entry', owner.entry)
    for (const card of owner.rebirth) visit('rebirth', card)
  }
  for (const card of owner.members) visit('members', card)
  return result
}
