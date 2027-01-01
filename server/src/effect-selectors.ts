import type { Piece, Side } from './game.ts'
import type { Maybe } from './effect-engine.ts'
import { thPrints } from './th-catalog.ts'
import { id, db } from './va-catalog.ts'
export const ch = (c: Maybe): c is Piece & { type: 'Character' } => c?.type === 'Character',
  re = (c: Maybe): c is Piece & { type: 'Rebirth' } => c?.type === 'Rebirth',
  energy = (p: Side) => p.energy.filter((c) => c.type !== 'Partner')
export const mem = (p: Side) => p.members.filter((c): c is Piece => !!c),
  board = (p: Side) => [...mem(p).filter((x) => !x.thIgnore), ...p.retire],
  lv = (p: Side) => board(p).length
export const has = (c: Maybe, s: string) => s.split(' ').includes(id(c))
// Whitespace inside a printed name is literal. Alternatives are separate strings.
export const named = (c: Maybe, ...fields: string[]) =>
  !!c && !c.thNoName && fields.some((field) => field.length > 0 && c.name.includes(field))

type NumericLimit = number | { min?: number; max?: number }
export interface CardFilter {
  type?: Piece['type']
  cost?: NumericLimit
  attack?: NumericLimit
  defense?: NumericLimit
  nameAny?: readonly string[]
  attributeAny?: readonly string[]
  attributeAll?: readonly string[]
}
export type CardRole = 'target' | 'memberCost' | 'handCost' | 'reference'
export type Eligible = (card: Piece, role?: CardRole) => boolean

function inRange(value: number, limit?: NumericLimit) {
  if (limit === undefined) return true
  if (!Number.isFinite(value)) return false
  if (typeof limit === 'number') return value === limit
  return (limit.min === undefined || value >= limit.min) && (limit.max === undefined || value <= limit.max)
}

export function matchesCard(
  card: Maybe,
  filter: CardFilter,
  attributes: readonly string[] | null | undefined = card
    ? (db.get(card.id) ?? thPrints.get(card.id))?.attributes
    : undefined,
) {
  if (!card || (filter.type !== undefined && card.type !== filter.type)) return false
  if (filter.nameAny && !named(card, ...filter.nameAny)) return false
  // A transformed card uses its current name and stats, never its hidden printed traits.
  const exact = (field: string) =>
    !card.mask &&
    !card.thNoName &&
    !card.thBlank &&
    field.length > 0 &&
    Array.isArray(attributes) &&
    attributes.includes(field)
  if (filter.attributeAny && !filter.attributeAny.some(exact)) return false
  if (filter.attributeAll && !filter.attributeAll.every(exact)) return false
  return (
    inRange(card.cost, filter.cost) &&
    inRange(card.attack, filter.attack) &&
    inRange(card.defense, filter.defense)
  )
}
export const distinct = (a: Piece[]) => new Set(a.map((c) => c.name)).size
export const lines = (c: Maybe) =>
  c && !c.mask && !c.thBlank
    ? (db.get(c.id) ?? thPrints.get(c.id))?.effect
        .split(/\n(?=【(?:スパーク|自|起|永|ブロッカー|キャンセル)】)/)
        .filter((x) => /^【(スパーク|自|起|永|ブロッカー|キャンセル)】/.test(x)) || []
    : []
export const spark = (c: Maybe) => lines(c).some((x) => x.startsWith('【スパーク】'))

export const chOrRe = (c: Maybe) => ch(c) || re(c)
