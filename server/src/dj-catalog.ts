import { readFileSync } from 'node:fs'
import type { Print } from './va-catalog.ts'
import type { Binding, Template } from './effect-templates.ts'
import type { Piece } from './game.ts'
import { thPrints } from './th-catalog.ts'
import { thBindings } from './th-bindings.ts'
import { djBindings } from './dj-bindings.ts'

export interface DJRule {
  key: string
  event: string
  op: string
  line: string
  group?: string
  level: number
  levelGroup?: string
  combo?: string
  once: boolean
  cost: number
}
const entities = new Map<string, string[]>()
for (const [prefix, bindings] of [
  ['DJ/', djBindings],
  ['TH/', thBindings],
] as const)
  for (const [ids, actions] of bindings)
    for (const id of ids.split(' ')) {
      if (entities.has(prefix + id)) throw Error('Duplicate entity ' + prefix + id)
      entities.set(prefix + id, actions.split(' '))
    }
export const djBook = new Map<string, Binding>()
export const thBook = new Map<string, Binding>()
export const djRules = new Map<string, DJRule>()
const byPrint = new Map<string, DJRule[]>()
const printedLines = new Map<string, string>()
const prints: Print[] = JSON.parse(readFileSync(new URL('../data/dj/cards.json', import.meta.url), 'utf8'))
for (const x of [...prints, ...thPrints.values()]) {
  const actions = entities.get(x.entityNumber)
  if (!actions || x.type === 'Partner') continue
  const lines = x.effect
    .split('\n')
    .filter((l) => /^(【|ⅰ|ⅱ)/.test(l))
    .join('\n')
    .split(/\n(?=【)/)
  const text = lines.join('\n')
  if (printedLines.has(x.entityNumber) && printedLines.get(x.entityNumber) !== text)
    throw Error('Ability mismatch ' + x.cardNumber)
  printedLines.set(x.entityNumber, text)
  if (lines.length + Number(x.entityNumber === 'DJ/PR-0047') !== actions.length)
    throw Error('Incomplete binding ' + x.cardNumber)
  const templates: Template[] = []
  const binding: Binding = {
    templates,
    attributes: x.attributes,
    printed: { attack: x.attack ?? 0, defense: x.defense ?? 0 },
  }
  const rules: DJRule[] = []
  for (const [i, token] of actions.entries()) {
    const line = lines[x.entityNumber === 'DJ/PR-0047' ? 0 : i]
    if (!line) throw Error('Missing ability ' + x.cardNumber)
    if (token.startsWith('@')) {
      templates.push(token.slice(1) as Template)
      continue
    }
    if (token === 'growth') binding.growth = true
    if (token === 'cancel' || token === 'cancelAll')
      binding.cancel = token === 'cancel' ? 'characterSpark' : 'sparkOrCancel'
    const [event, op = ''] = token.split(':')
    const head = line.split('：')[0]
    const lv = head.match(/【?本領発揮Lv(.)】?(?:〔([^〕]+)〕|(【のびしろ】))?/)
    const combo = head.match(/【Reコンボ】(?:《([^》]+)》)?/)
    const key = 'dj/' + x.entityNumber + '/' + i
    const rule: DJRule = {
      key,
      event,
      op,
      line,
      group: line.match(/〔([^〕]+)〕/)?.[1],
      level: Number(lv?.[1].normalize('NFKC') ?? 0),
      levelGroup: lv?.[2] ?? lv?.[3],
      combo: combo ? (combo[1]?.trim() ?? '') : undefined,
      once: head.includes('【ターン１】') || line.includes('ターン１回'),
      cost: Number(line.normalize('NFKC').match(/エネ(\d+)/)?.[1] ?? 0),
    }
    rules.push(rule)
    djRules.set(key, rule)
  }
  byPrint.set(x.cardNumber, rules)
  const book = x.entityNumber.startsWith('TH/') ? thBook : djBook
  book.set(x.cardNumber, binding)
}
export const sharedBook = new Map([...djBook, ...thBook])
export const djEvents = (c: Piece | null | undefined, event: string) =>
  c && !c.mask && !c.thBlank ? (byPrint.get(c.id)?.filter((x) => x.event === event) ?? []) : []
export const djHas = (c: Piece | null | undefined, op: string) => djEvents(c, 'aura').some((x) => x.op === op)
export const djGroup = (c: Piece | null | undefined, group?: string) =>
  !!c &&
  !c.mask &&
  !c.thBlank &&
  !c.thNoName &&
  !!group &&
  !!sharedBook.get(c.id)?.attributes?.includes(group)
export const djGrowth = (c: Piece) => !c.mask && !c.thBlank && !!sharedBook.get(c.id)?.growth
