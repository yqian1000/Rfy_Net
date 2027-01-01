export function fixture(pool: import('../server/src/types.ts').PoolCard[], prefix = 'KGND/'): import('@rfy/contracts').Entry[] {
  const unique = new Map<string, string>()
  for (const card of pool
    .filter((c) => c.type === 'Character' && c.id.startsWith(prefix))
    .sort((a, b) => a.cost - b.cost)) {
    if (!unique.has(card.name)) unique.set(card.name, card.id)
  }
  const partner = pool.find((c) => c.type === 'Partner' && c.id.startsWith(prefix))
  return [
    ...[...unique.values()]
      .slice(0, 13)
      .map((id, i): import('@rfy/contracts').Entry => [id, i === 12 ? 2 : 4]),
    [partner!.id, 3],
  ]
}
