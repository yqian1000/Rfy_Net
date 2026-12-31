import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createServer } from 'node:http'

const root = fileURLToPath(new URL('../', import.meta.url))
const digest = createHash('sha256')
function read(path: string) {
  const data = JSON.parse(readFileSync(join(root, path), 'utf8').replace(/^\uFEFF/, ''))
  digest.update(path + '\n' + JSON.stringify(data) + '\n')
  return data
}
const rules = read('rules/baseline.json')
const { titles } = read('rules/title-series-card-map.json')
const restrictions = read('rules/deck-special-restrictions.json')
const cards = new Map()
const effects = new Map()
const series = []
const issues: Record<string, string[]> = {
  missingImage: [],
  missingStats: [],
  emptyCharacterEffect: [],
  partnerWithText: [],
  unknownRestriction: [],
  unknownSeries: [],
}
const dirs = readdirSync(join(root, 'data'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
const strings = 'cardNumber originalNumber entityNumber name type workId workDirectory'.split(' ')
const optionalText = 'work product productId rarity effect imageUrl imageFile sourceUrl'.split(' ')
for (const dir of dirs) {
  const rows = read('data/' + dir + '/cards.json')
  if (!Array.isArray(rows) || !rows.length) throw Error(dir + ' 缺少卡片数组')
  const ids = new Set()
  const counts = { dir, Character: 0, Partner: 0, Rebirth: 0 }
  for (const c of rows) {
    const key = c.cardNumber
    if (
      strings.some((k) => typeof c[k] !== 'string' || !c[k].trim()) ||
      optionalText.some((k) => typeof c[k] !== 'string') ||
      !['Character', 'Partner', 'Rebirth'].includes(c.type) ||
      c.workDirectory !== dir ||
      c.workId !== dir ||
      !Number.isSafeInteger(c.id) ||
      typeof c.isCpSpecial !== 'boolean' ||
      ['cardNumberPrefixes', 'titleIds'].some(
        (k) => !Array.isArray(c[k]) || c[k].some((v) => typeof v !== 'string'),
      ) ||
      !c.titleIds.length ||
      ['cost', 'attack', 'defense'].some((k) => c[k] !== null && !Number.isInteger(c[k]))
    )
      throw Error(dir + ' 字段异常 ' + key)
    if (cards.has(key) || ids.has(c.id)) throw Error(dir + ' 编号重复 ' + key)
    ids.add(c.id)
    cards.set(key, c)
    counts[c.type as 'Partner' | 'Character' | 'Rebirth']++
    if (!effects.has(c.entityNumber)) effects.set(c.entityNumber, new Set())
    effects.get(c.entityNumber).add(c.effect)
    if (!/^img\/[^/\\]+\.png$/.test(c.imageFile)) issues.missingImage.push(key)
    if (c.type === 'Character') {
      if ([c.cost, c.attack, c.defense].includes(null)) issues.missingStats.push(key)
      if (!c.effect.trim()) issues.emptyCharacterEffect.push(key)
    }
    if (c.type === 'Partner' && c.effect.trim()) issues.partnerWithText.push(key)
  }
  series.push(counts)
}
for (const r of restrictions.maxCopiesPerCardType)
  if (!effects.has(r.entityNumber)) issues.unknownRestriction.push(r.entityNumber)
for (const dir of new Set([
  ...rules.pilotSeries,
  ...titles.flatMap((t: { seriesIds: string[] }) => t.seriesIds),
]))
  if (!dirs.includes(dir)) issues.unknownSeries.push(dir)
const summary = {
  poolVersion: rules.poolVersion,
  catalogHash: digest.digest('hex'),
  directories: dirs.length,
  titles: titles.length,
  prints: cards.size,
  entities: effects.size,
  differingEffectText: [...effects.values()].filter((s) => s.size > 1).length,
  emptyPrefixes: [...cards.values()].filter((c) => !c.cardNumberPrefixes.length).length,
  issues,
}
console.log(JSON.stringify(summary, null, 2))
const manifest = JSON.stringify({ ...summary, series }, null, 2) + '\n'
const path = join(root, 'rules/catalog.json')
if (process.argv.includes('--snapshot')) writeFileSync(path, manifest)
else if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== manifest)
  throw Error('卡池与快照不一致，请核对数据与版本')

if (process.argv.includes('--serve')) {
  const endpoints = new Map([
    ['/', manifest],
    ['/rules', JSON.stringify(rules)],
  ])
  for (const dir of dirs) {
    endpoints.set(
      '/cards/' + encodeURIComponent(dir),
      JSON.stringify([...cards.values()].filter((c) => c.workDirectory === dir)),
    )
  }
  createServer((req, res) => {
    const body = endpoints.get(req.url!)
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(body ?? '{}')
  }).listen(4173, '127.0.0.1', () => console.log('http://127.0.0.1:4173/'))
}
