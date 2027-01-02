import test from 'node:test'
import assert from 'node:assert/strict'
import { openingChoices } from '../public/board.ts'

test('opening groups by ability then descending cost without reassigning action indices', () => {
  const groups = ['block', 'cancel', 'spark', 'normal']
  const starters = Array.from({ length: 8 }, (_, key) => ({
    key,
    id: String(key),
    name: 'Test',
    type: 'Character',
    cost: key < 4 ? 1 : 2,
    attack: 1,
    defense: 1,
  }))
  const actions = starters.map(({ key }) => ({ kind: 'open' as const, card: key }))
  const details = Object.fromEntries(
    starters.map(({ id, key }) => [id, { tags: key % 4 === 3 ? [] : [groups[key % 4]] }]),
  )
  const result = openingChoices({ starters: starters.reverse(), actions, details })
  assert.deepEqual(
    result.map(({ card }) => card.key),
    [7, 3, 6, 2, 5, 1, 4, 0],
  )
  for (const { card, index } of result) assert.equal(actions[index].card, card.key)
})
