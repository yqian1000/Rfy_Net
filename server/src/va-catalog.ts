import { sharedBook } from './dj-catalog.ts'
import { readFileSync } from 'node:fs'
export interface Print extends Omit<import('./game.ts').Definition, 'id'> {
  cardNumber: string
  entityNumber: string
  effect: string
  titleIds: string[]
  attributes?: string[] | null
}
const prints: Print[] = JSON.parse(readFileSync(new URL('../data/va/cards.json', import.meta.url), 'utf8'))
export const db = new Map(prints.filter((c) => c.titleIds.includes('va')).map((c) => [c.cardNumber, c]))
export const isVA = (c: { id: string }) => db.has(c.id)
export const id = (c?: { id: string; mask?: unknown } | null) =>
  c && !c.mask
    ? (db
        .get(c.id)
        ?.entityNumber.replace('KGND/001B-', '')
        .replace('KGND/001T-', 'T')
        .replace('KGND/PR-', 'P')
        .replace(/^([TP]?)0+/, '$1') ?? '')
    : ''

export const supportsEffects = (card: { id: string; type: string }) =>
  card.type === 'Partner' || isVA(card) || sharedBook.has(card.id)
