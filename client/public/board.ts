import type { Action, Piece, Side, Game as Match } from '../../server/src/game.ts'
export type { Action, Candidate } from '../../server/src/game.ts'
export type Art = typeof import('./arena.ts').art
export type Card = Piece & {
  covered?: boolean
  effectId?: string
  effectText?: string
  seat?: number
  zone?: string
}
export type Player = Omit<Side, 'deck' | 'hand' | 'energy'> & {
  deck: number
  hand: Card[] | number
  energy: Card[]
  continuous: number[]
}
export type Board = {
  phase: string
  actor: number
  turn: number
  first?: number | null
  players: Player[]
  events: Match['events']
  result: Match['result']
}
export type Gain = { seat: number; id?: string }
export type Frame = Board &
  (
    | { kind: 'gain'; target: Gain }
    | { kind: 'activate' | 'cancelled'; target: Card }
    | { kind: 'blocked'; target: { slot: number; pa: boolean } }
    | { kind: 'attack' | 'pa' | 'reveal' | 'flip'; target: number }
    | {
        kind:
          | 'placementPause'
          | 'openingOrder'
          | 'openingDraw'
          | 'openingReveal'
          | 'cleanup'
          | 'step'
          | 'vacate'
          | 'move'
          | 'draw'
          | 'damage'
          | 'retire'
          | 'turn'
          | 'effect'
          | 'phase'
          | 'charge'
          | 'play'
          | 'set'
          | 'end'
          | 'standby'
        target?: unknown
      }
  )
export type Game = Board & {
  id: string
  version: number
  va: boolean
  prompt?: string
  kind?: string
  target?: unknown
  actions: Action[]
  starters: Card[]
  frames?: Frame[]
  details?: Record<string, Partial<Card> & { rarity?: string; tags?: string[]; attributes?: string[]; effect?: string }>
}

export function openingChoices({ actions, starters, details }: Pick<Game, 'actions' | 'starters' | 'details'>) {
  const cards = new Map(starters.map((c) => [c.key, c]))
  return actions
    .map((action, index) => {
      const card = cards.get(action.card!)!
      const tags = details?.[card.id]?.tags ?? []
      const group = tags.includes('spark') ? 1 : tags.includes('cancel') ? 2 : tags.includes('block') ? 3 : 0
      return { card, index, group }
    })
    .sort((a, b) => a.group - b.group || b.card.cost - a.card.cost)
}
