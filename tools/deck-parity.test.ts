import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspectDeck } from '@rfy/deck-rules'

import type { Card, Entry, Limits } from '@rfy/contracts'
const read = (name: string) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const rules = JSON.parse(read('server/rules/baseline.json'))
const limits = JSON.parse(read('server/rules/deck-special-restrictions.json')).maxCopiesPerCardType
test('accepted construction constants and exact validation order', () => {
  assert.deepEqual([rules.mainDeck, rules.partners, rules.maxRebirth, rules.maxSameName], [50, 3, 8, 4])
  assert.deepEqual(inspectDeck(new Map(), [], rulesWithLimits()), {
    canSave: true,
    errors: ['伙伴卡需要 3 张，当前 0 张，还缺 3 张', '主卡组需要 50 张，当前 0 张，还缺 50 张'],
  })
})
function rulesWithLimits() {
  return { ...rules, restrictions: [] }
}
const pool = new Map<string, Card>(
  Array.from({ length: 51 }, (_, i) => [
    String(i),
    { name: 'C' + i, entityNumber: 'E' + i, type: i < 8 ? 'Rebirth' : 'Character' },
  ]),
)
pool.set('P', { type: 'Partner', name: 'P', entityNumber: 'P' })
pool.set('alt', { ...pool.get('8')! })
pool.set('ban', { ...pool.get('9')!, effect: 'このカードは実際のファイトでは使用できません' })
const full: Entry[] = [...Array.from({ length: 50 }, (_, i): Entry => [String(i), 1]), ['P', 3]]
function check(cards: Entry[], save: boolean, ok: boolean, restrictions: Limits['restrictions'] = []) {
  const policy = { ...rules, restrictions }
  const result = inspectDeck(pool, cards, policy)
  assert.deepEqual(inspectDeck(new Map(pool), new Map(cards), JSON.parse(JSON.stringify(policy))), result)
  assert.equal(result.canSave, save)
  assert.equal(!result.errors.length, ok)
}
test('complete deck, draft, excess, unknown card, forbidden text and same name', () => {
  check(full, true, true)
  check(full.slice(1), true, false)
  check([...full, ['50', 1]], false, false)
  for (const pair of [
    ['P', 4],
    ['unknown', 1],
    ['ban', 1],
    ['8', 4],
  ] as Entry[]) {
    check([pair, ...(pair[0] === '8' ? [['alt', 1] as Entry] : [])], false, false)
  }
  check(
    [
      ['0', 4],
      ['1', 4],
      ['2', 1],
    ],
    false,
    false,
  )
})
test('all approved restrictions count parallel prints together', () => {
  assert.equal(rules.legacyRestrictionsApproved, true)
  for (const limit of limits) {
    const card = { ...pool.get('8')!, entityNumber: limit.entityNumber }
    pool.set('base', card)
    pool.set('parallel', card)
    check([['base', 1]], limit.maxCopies > 0, false, [limit])
    check(
      [
        ['base', 1],
        ['parallel', Math.max(1, limit.maxCopies)],
      ],
      false,
      false,
      [limit],
    )
  }
})
