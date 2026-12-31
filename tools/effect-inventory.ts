import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const root = new URL('../server/data/', import.meta.url)
const groups = new Map<string, Map<string, Set<string>>>(),
  entities = new Set<string>(),
  titles = new Set<string>(),
  review = new Map<string, { id: string; title: string; text: string }>()
let prints = 0
for (const dir of readdirSync(root).sort()) {
  if (!/^[a-z0-9α]+$/.test(dir)) continue
  for (const card of JSON.parse(
    readFileSync(new URL(dir + '/cards.json', root), 'utf8'),
  ) as import('../server/src/va-catalog.ts').Print[]) {
    prints++
    const { entityNumber: id, titleIds, cardNumber } = card
    assert(id && titleIds.length === 1, cardNumber)
    const title = titleIds[0]
    entities.add(id)
    titles.add(title)
    const parts = (card.effect || '')
      .normalize('NFKC')
      .replace(/\r/g, '')
      .trim()
      .split(/\n(?=\s*【(?:スパーク|自|永|起|ブロッカー|キャンセル|のびしろ)】)/)
    for (const part of parts) {
      const text = part.replace(/\s+/g, '')
      if (!text) continue
      if (!/^【(スパーク|自|永|起|ブロッカー|キャンセル|のびしろ)】/.test(text)) {
        review.set(id + ' ' + text, { id, title, text })
        continue
      }
      if (!groups.has(text)) groups.set(text, new Map())
      const cards = groups.get(text)!
      if (!cards.has(id)) cards.set(id, new Set())
      cards.get(id)!.add(title)
    }
  }
}
const rows = []
for (const [text, cards] of groups) {
  const series = [...new Set([...cards.values()].flatMap((x) => [...x]))].sort()
  if (cards.size < 10 || series.length < 2) continue
  rows.push({ text, count: cards.size, series, ids: [...cards.keys()].sort() })
}
rows.sort((a, b) => b.count - a.count)
const summary = {
  prints,
  entities: entities.size,
  titles: titles.size,
  groups: groups.size,
  templates: rows.length,
  covered: new Set(rows.flatMap((x) => x.ids)).size,
  va: rows.filter((x) => x.series.includes('va')).length,
  review: review.size,
}
console.log(summary)
const out = new URL('../docs/features/effects/', import.meta.url)
writeFileSync(
  new URL('template-candidates.json', out),
  JSON.stringify({ summary, rows, review: [...review.values()] }, null, 2) + '\n',
)
writeFileSync(
  new URL('template-index.md', out),
  [
    '# 跨系列重复能力候选',
    '',
    '运行 node tools/effect-inventory.ts 生成。[实体编号与待复核文本](template-candidates.json) · [迁移方案](../../MIGRATION.md)',
    '按实体编号去重，至少 10 张且至少 2 个 titleId。仅代表规范化文本相同，未审核裁定。覆盖数为至少命中一项的实体数。',
    '',
    '| 实体数 | 系列数 | 含 VA | 能力文本 |',
    '|---:|---:|---|---|',
    ...rows.map(
      (r) =>
        '| ' +
        r.count +
        ' | ' +
        r.series.length +
        ' | ' +
        (r.series.includes('va') ? '是' : '') +
        ' | ' +
        r.text.replaceAll('|', '&#124;') +
        ' |',
    ),
    '',
  ].join('\n'),
)
