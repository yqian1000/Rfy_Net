export function fixture(pool) {
  const unique = new Map()
  for (const card of pool
    .filter((c) => c.type === 'Character' && c.id.startsWith('KGND/'))
    .sort((a, b) => a.cost - b.cost)) {
    if (!unique.has(card.name)) unique.set(card.name, card.id)
  }
  const partner = pool.find((c) => c.type === 'Partner' && c.id.startsWith('KGND/'))
  return [...[...unique.values()].slice(0, 13).map((id, i) => [id, i === 12 ? 2 : 4]), [partner.id, 3]]
}
