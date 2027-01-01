import test from 'node:test'
import assert from 'node:assert/strict'
import { nickname } from '../src/profile.ts'

test('nickname normalizes width and rejects separated words, kana variants and controls', () => {
  assert.equal(nickname(' 星空Ｒinりん '), '星空Rinりん')
  for (const value of [
    '傻 逼',
    'Ｆ.u_C-k',
    'バカ',
    'ﾊﾞｶ',
    '死ね',
    'a\u200bb',
    '---',
    'x'.repeat(17),
    null,
  ]) {
    assert.equal(nickname(value), null)
  }
})
