import type { Game, Side, Piece, Emit, Action } from './game.ts'
export type Maybe = Piece | null | undefined
export type Trigger = [Side, Piece, string, (Piece | number | null)?, Piece?]
export type Destination = 'deck' | 'entry' | 'energy' | 'hand' | 'waiting' | 'retire' | 'rebirth' | 'bottom'
// Replay a single command from its pre-action snapshot with validated choices.
const pause = Symbol()
export const finished = Symbol()
export function beginCommand(g: Game, action: Action, paid: Piece[], emit?: Emit) {
  const base = g.pending?.base ?? structuredClone(g),
    answers = g.pending ? [...g.pending.answers, action.index!] : []
  const a = g.pending?.a ?? action,
    keys = g.pending?.keys ?? paid.map((c) => c.key)
  const s = structuredClone(base),
    turn = s.actor,
    P = s.players[turn],
    D = s.players[1 - turn],
    queue: Trigger[] = []
  const prompts = !g.pending || g.pending.prompts === true
  const fieldPrompts = !g.pending || g.pending.fieldPrompts === true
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
  ): T | undefined {
    if (!options.length) return
    if (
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
      const zone = other(p).energy
      if (zone.includes(x) && x.type !== 'Partner')
        return (
          '对方盖放能量 ' +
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
        if (other(p).energy.includes(x) && x.type !== 'Partner') return { hidden: true }
        const field = s.players.some((u) => u.entry === x || u.members.includes(x))
        return { key: x.key, id: x.id, name: x.name, type: x.type, field, mask: !!x.mask }
      })
      s.pending = {
        base,
        a,
        keys,
        answers,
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
    return options[answers[cursor++]]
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
  return { s, P, D, a, keys, ask, queue, prompts, frame, other, log, execute }
}
export type Session = ReturnType<typeof beginCommand>
export function nextTrigger(
  queue: Trigger[],
  P: Side,
  D: Side,
  ask: Session['ask'],
  effectLine: (c: Piece, k: string) => string | undefined,
) {
  const p = queue.some((t) => t[0] === P) ? P : D,
    l = queue.filter((t) => t[0] === p)
  const labels = l.map(
    ([, c, k, , original = c], i) => i + 1 + ' ' + c.name + ' ' + (effectLine(original, k) || k),
  )
  const item = l[labels.indexOf(ask(p, '选择先结算的能力', labels)!)]
  queue.splice(queue.indexOf(item), 1)
  return item
}

export type Step<C> = (context: C) => unknown

// Registry entries contain code only. Suspensions persist the command and answers, never closures.
export class EffectRegistry<C> {
  private readonly programs = new Map<string, readonly Step<C>[]>()
  register(keys: string, ...steps: Step<C>[]) {
    if (!steps.length) throw Error('空效果')
    const ids = keys.split(' ')
    if (new Set(ids).size !== ids.length || ids.some((id) => !id || this.programs.has(id)))
      throw Error('重复或无效能力 ' + keys)
    for (const id of ids) this.programs.set(id, steps)
  }
  has(key: string) {
    return this.programs.has(key)
  }
  resolve(key: string, context: C) {
    const steps = this.programs.get(key)
    if (!steps) throw Error('未配置能力 ' + key)
    for (const step of steps) step(context)
  }
}

export function when<C>(condition: (ctx: C) => boolean, ...steps: Step<C>[]): Step<C> {
  return (ctx) => {
    if (condition(ctx)) for (const step of steps) step(ctx)
  }
}

export interface Operations {
  p: Side
  c: Piece
  draw: (player: Side, n?: number) => void
  topEnergy: (n: number) => void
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
  remove:
    <C extends Operations>(count: number | ((ctx: C) => number), select: (ctx: C) => Maybe): Step<C> =>
    (ctx) => {
      const limit = typeof count === 'number' ? count : count(ctx)
      for (let i = 0; i < limit; i++) if (!ctx.kill(select(ctx))) break
    },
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
  mode?: string
  modes: string[]
  refresh: (game: Game) => void
}

type Hooks = Pick<Context, 'draw' | 'move' | 'place' | 'remove' | 'targets' | 'yes' | 'refresh'> & {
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
  const pick = <T extends Piece | string>(l: (T | null | undefined)[], opt = false, t = '选择目标') =>
    ask(
      p,
      c.name + ' · ' + t,
      l.filter((x): x is T => !!x),
      opt,
    )
  const own = (opt = false) => pick(mem(p), opt),
    enemy = (opt = false, l: Maybe[] = mem(d)) => pick(targets(d, l, ch(c)), opt)
  const discard = (x: Maybe) => move(p, x, 'waiting'),
    kill = (x: Maybe) => move(d, x, 'waiting'),
    revive = (opt = false) => place(p, pick(w.filter(ch), opt))
  const pay = (n: number) => {
    if (p.energy.filter((x) => !x.rest).length < n || !yes(p, '支付 ' + n + ' 能量？')) return false
    while (n--) pick(p.energy.filter((x) => !x.rest))!.rest = true
    return true
  }
  const reveal = (u: Side, n: number) => {
    const l = u.deck.slice(-n).reverse()
    log(u, '公开 ' + l.map((x) => x.name).join('、'))
    return l
  }
  const topEnergy = (n: number) => {
    while (n--) {
      const x = top(s, p)
      move(p, x, 'energy', true)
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
    pick,
    own,
    enemy,
    discard,
    kill,
    revive,
    pay,
    reveal,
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
  once: boolean
  manual: boolean
  spark: boolean
  line?: string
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
  let mode
  // Manual skills are confirmed before payment. Legacy snapshots retain their answer order.
  if (!manual) {
    if (prompts && p.seat === 0 && info) {
      mode = ask(p, c.name, modes.length ? modes : ['发动'], info.optional, false, '', info)
      if (!mode) return
    } else if (once && !hooks.yes(p, '发动 ' + c.name + '？')) return
  }
  if (once) c.used = s.turn
  emitActivation(frame, p, c, original, line)
  log(p, '发动 · ' + c.name)
  if (spark && cancel(p, c)) return
  programs.resolve(k, createContext(session, hooks, p, c, k, reference, mode, modes))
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
