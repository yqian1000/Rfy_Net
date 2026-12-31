import type { Card, Entry, Limits } from '@rfy/contracts'
export function copyLimit(card: Card, rules: Limits) {
  if (card.effect?.includes('このカードは実際のファイトでは使用できません')) return 0
  return rules.restrictions.find((r) => r.entityNumber === card.entityNumber)?.maxCopies
}

// Shared by the editor and the API. Drafts may be short of the required counts.
export function inspectDeck(pool: ReadonlyMap<string, Card>, cards: Iterable<Entry>, rules: Limits) {
  const errors = []
  const names = new Map<string, number>()
  const entities = new Map<string, number>()
  let main = 0,
    partners = 0,
    rebirth = 0
  for (const [id, count] of cards) {
    const card = pool?.get(id)
    if (!card) {
      errors.push(id + ' 不属于当前系列卡池')
      continue
    }
    const limit = copyLimit(card, rules)
    if (limit === 0) errors.push('「' + card.name + '」' + id + ' 禁止投入')
    if (card.type === 'Partner') {
      partners += count
      continue
    }
    main += count
    if (card.type === 'Rebirth') rebirth += count
    names.set(card.name, (names.get(card.name) || 0) + count)
    entities.set(card.entityNumber, (entities.get(card.entityNumber) || 0) + count)
  }
  if (rebirth > rules.maxRebirth)
    errors.push('Rebirth 卡最多 ' + rules.maxRebirth + ' 张，当前 ' + rebirth + ' 张')
  for (const [name, count] of names) {
    if (count > rules.maxSameName)
      errors.push('「' + name + '」同名最多 ' + rules.maxSameName + ' 张，当前 ' + count + ' 张')
  }
  for (const { entityNumber, maxCopies } of rules.restrictions) {
    if (maxCopies === 0) continue
    const count = entities.get(entityNumber) || 0
    if (count > maxCopies)
      errors.push(entityNumber + ' 限制为 ' + maxCopies + ' 张，当前 ' + count + ' 张')
  }
  const canSave = !errors.length && main <= rules.mainDeck && partners <= rules.partners
  for (const [label, count, required] of [
    ['主卡组', main, rules.mainDeck],
    ['伙伴卡', partners, rules.partners],
  ] as const) {
    if (count !== required)
      errors.unshift(
        label +
          '需要 ' +
          required +
          ' 张，当前 ' +
          count +
          ' 张，' +
          (count < required ? '还缺 ' : '超出 ') +
          Math.abs(required - count) +
          ' 张',
      )
  }
  return { errors, canSave }
}
