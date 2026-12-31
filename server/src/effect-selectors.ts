import type { Piece, Side } from './game.ts'
import type { Maybe } from './effect-engine.ts'
import { id, db } from './va-catalog.ts'
export const ch = (c: Maybe): c is Piece & { type: 'Character' } => c?.type === 'Character',
  re = (c: Maybe): c is Piece & { type: 'Rebirth' } => c?.type === 'Rebirth',
  energy = (p: Side) => p.energy.filter((c) => c.type !== 'Partner')
export const mem = (p: Side) => p.members.filter((c): c is Piece => !!c),
  board = (p: Side) => [...mem(p), ...p.retire],
  lv = (p: Side) => board(p).length
export const has = (c: Maybe, s: string) => s.split(' ').includes(id(c)),
  named = (c: Maybe, s: string) => c && s.split(' ').some((n) => c.name.includes(n))
export const distinct = (a: Piece[]) => new Set(a.map((c) => c.name)).size
export const lines = (c: Maybe) =>
  c && !c.mask
    ? db
        .get(c.id)
        ?.effect.split(/\n(?=【(?:スパーク|自|起|永|ブロッカー|キャンセル)】)/)
        .filter((x) => /^【(スパーク|自|起|永|ブロッカー|キャンセル)】/.test(x)) || []
    : []
export const spark = (c: Maybe) => lines(c).some((x) => x.startsWith('【スパーク】'))

export const chOrRe = (c: Maybe) => ch(c) || re(c)
