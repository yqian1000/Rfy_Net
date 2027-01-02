export interface Card {
  name: string
  entityNumber: string
  type: string
  effect?: string
}
export type Entry = [string, number]
export interface Limits {
  mainDeck: number
  partners: number
  maxRebirth: number
  maxSameName: number
  restrictions: { entityNumber: string; maxCopies: number; titleId: string }[]
}
export interface Player {
  uid: number
  username: string
  avatar?: string
  provider: 'email' | 'local' | 'google' | 'discord'
  score: number
  wins: number
  totalMatches: number
  deckCount: number
  expires: number
}
export interface Session {
  emailVerification?: boolean
  ban?: { until: number; reason: string }
  user: Player | null
  providers: Partial<Record<Player['provider'], boolean>>
  expired: boolean
}
export interface Deck {
  starter?: string
  unsupportedEffects?: string[]
  id?: number
  version?: number
  title: string
  name: string
  cards: Entry[]
  errors?: string[]
  cachedAt?: number
}
export interface Series {
  automated?: boolean
  id: string
  name: string
  cover?: string
  rules: Limits
}

export function validEntries(
  cards: unknown,
  baseline: Pick<Limits, 'mainDeck' | 'partners'>,
): cards is Entry[] {
  if (!Array.isArray(cards) || cards.length > baseline.mainDeck + baseline.partners) return false
  const ids = new Set()
  for (const entry of cards) {
    if (!Array.isArray(entry) || entry.length !== 2) return false
    const [id, n] = entry
    if (typeof id !== 'string' || ids.has(id) || !Number.isSafeInteger(n) || n < 1 || n > baseline.mainDeck)
      return false
    ids.add(id)
  }
  return true
}

export type RoomMode = 'cpu' | 'duel'
export type RoomPhase = 'waiting' | 'playing' | 'finished' | 'closed'
export interface TableInfo {
  turnSeconds?: number
  deadline?: number
  code: string
  name: string
  mode: RoomMode
  phase: RoomPhase
  mine: boolean
  private: boolean
  seats: {
    name: string
    online: boolean
    ready: boolean
    rematch?: boolean
    offlineSince?: number
  }[]
}
export interface RoomAction {
  id: string
  version: number
  index?: number
  loopCount?: number
  selection?: number[]
  payment?: number[]
  concede?: boolean
}
export interface RoomMessage {
  matchId?: string
  op: 'rematch' | 'decline' | 'ready' | 'cancel' | 'leave' | 'act' | 'sync'
  requestId: string
  deck?: number
  version?: number
  action?: RoomAction
}
