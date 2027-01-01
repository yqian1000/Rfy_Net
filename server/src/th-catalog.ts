import { readFileSync } from 'node:fs'
import type { Print } from './va-catalog.ts'

// Apply only approved punctuation corrections to the runtime copy.
const corrections: Record<string, [string, string]> = {
  'TH/001B-014': ['自【エントリー】', '【自】【エントリー】'],
  'TH/001B-017': ['自【エントリー】', '【自】【エントリー】'],
  'TH/002B-020': ['{永夜抄}', '〔永夜抄〕'],
  'TH/002B-033': ['〔永夜抄｝', '〔永夜抄〕'],
  'TH/001E-012': ['Reコンボ@', '【Reコンボ】'],
}
const prints: Print[] = JSON.parse(readFileSync(new URL('../data/th/cards.json', import.meta.url), 'utf8'))
export const thPrints = new Map(
  prints.map((x) => {
    const fix = corrections[x.entityNumber]
    const effect = fix ? x.effect.replace(...fix) : x.effect
    return [x.cardNumber, { ...x, effect }]
  }),
)
