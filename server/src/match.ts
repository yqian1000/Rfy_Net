import { randomUUID, randomInt } from 'node:crypto'
import {
  act,
  bot,
  choices,
  concede,
  createGame,
  view,
  type Game,
  type Definition,
  type Emit,
} from './game.ts'
import { cardDetails } from './decks.ts'

export type Command = {
  id: string
  version: number
  index?: number
  loopCount?: number
  selection?: number[]
  payment?: number[]
  concede?: boolean
  expiry?: 'leave' | 'offline' | 'abandoned' | 'admin'
  note?: string
}
export type Step = {
  seat: number
  command: Command
  action: unknown
  effects: { kind: string; target?: unknown }[]
  turn: number
  phase: string
  version: number
}
export function startMatch(decks: Definition[][], seed = randomInt(2 ** 32)) {
  const g = createGame(decks, seed)
  if (decks.every((deck) => deck.some((c) => c.initial))) {
    for (const deck of decks) {
      const id = deck.find((c) => c.initial)!.id
      const index = choices(g).findIndex((a) =>
        g.players[g.actor].deck.some((c) => c.key === a.card && c.id === id),
      )
      act(g, g.actor, g.version, index)
    }
  }
  g.id = randomUUID()
  return g
}
// Clients always display their own seat at the bottom. Instance keys never change.
function project(g: Game, seat: number, frame = false) {
  const state = view(g, seat, frame)
  const relative = (n: number) => (seat === 1 ? 1 - n : n)
  return {
    ...state,
    actor: relative(state.actor),
    first: state.first == null ? undefined : relative(state.first),
    result: state.result && {
      ...state.result,
      winner: state.result.winner < 0 ? -1 : relative(state.result.winner),
    },
    players: [state.players[seat], state.players[1 - seat]].map((p, i) => ({
      ...p,
      seat: i,
    })),
    events: state.events.map((e) => ({ ...e, seat: relative(e.seat) })),
  }
}
function relativeTarget(kind: string, target: unknown, seat: number) {
  if (!seat) return target
  if (typeof target === 'number' && ['move', 'vacate', 'reveal'].includes(kind)) return 1 - target
  if (target && typeof target === 'object' && 'seat' in target && typeof target.seat === 'number')
    return { ...target, seat: 1 - target.seat }
  return target
}
type Frame = ReturnType<typeof project> & { kind: string; target: unknown }
export function snapshot(g: Game, seat: number, frames: Frame[] = []) {
  const state = project(g, seat)
  if (!state.starters || !state.actions) throw Error('快照不完整')
  const ids = new Set<string>(state.starters.map((c) => c.id))
  for (const a of state.actions ?? []) if (a.candidate?.id) ids.add(a.candidate.id)
  for (const frame of frames) {
    if (frame.kind === 'activate') {
      const target = frame.target as { id: string; effectId: string }
      ids.add(target.id)
      ids.add(target.effectId)
    }
  }
  for (const frame of [...frames, state])
    for (const p of frame.players) {
      for (const c of [
        p.entry,
        ...(p.entry?.souls || []),
        ...p.members,
        ...p.energy,
        ...p.rebirth,
        ...p.retire,
        ...p.waiting,
        ...(Array.isArray(p.hand) ? p.hand : []),
      ])
        if (c && 'id' in c && c.id && !c.mask) ids.add(c.id)
    }
  return {
    id: g.id,
    ...state,
    frames,
    details: Object.fromEntries([...ids].map((id) => [id, cardDetails(id)])),
  }
}
export function advance(input: Game, seat: number, command: Command, computer: boolean) {
  if (!input.id || input.id !== command.id || ![0, 1].includes(seat)) throw Error('对局已改变，请重新进入')
  const g = structuredClone(input)
  const frames: Frame[][] = [[], []],
    steps: Step[] = []
  function apply(who: number, c: Command) {
    const step: Step = {
      seat: who,
      command: c,
      version: g.version,
      phase: g.phase,
      turn: g.turn,
      effects: [],
      action: c.concede ? { kind: 'concede' } : choices(g)[c.index!],
    }
    const emit: Emit = (kind, target, state = g) => {
      step.effects.push({ kind, target })
      for (const side of computer ? [0] : [0, 1])
        frames[side].push({
          ...project(state, side, true),
          kind,
          target: relativeTarget(kind, target, side),
        })
    }
    if (c.expiry) {
      if (g.result || c.version !== g.version) throw Error('对局已结束')
      g.version++
      g.phase = 'finished'
      g.result =
        c.expiry === 'leave'
          ? { winner: 1 - who, reason: '离开房间' }
          : c.expiry === 'offline'
            ? { winner: 1 - who, reason: '断线超时' }
            : c.expiry === 'admin'
              ? { winner: -1, reason: c.note || '管理员终止' }
              : { winner: -1, reason: '双方离线，未计胜负' }
      g.events.push({ turn: g.turn, seat: who, text: g.result.reason })
    } else if (c.concede === true) concede(g, who, c.version)
    else act(g, who, c.version, c.index!, emit, c.payment, c.selection, c.loopCount)
    // A restored pending VA snapshot can predate the room identity.
    g.id = input.id
    steps.push(step)
  }
  apply(seat, command)
  while (computer && !g.result && g.actor === 1) {
    if (steps.length >= 256) throw Error('电脑行动超限')
    apply(1, { id: input.id, version: g.version, index: bot(g) })
  }
  return { game: g, steps, frames }
}
export function replay(initial: Game, steps: Step[]) {
  let g = initial
  for (const step of steps) g = advance(g, step.seat, step.command, false).game
  return g
}
