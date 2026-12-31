import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Print } from '../server/src/va-catalog.ts'

const root = new URL('../server/data/', import.meta.url)
const out = new URL('../docs/features/effects/', import.meta.url)
const qa = new Map<string, string[]>()
const { entries } = JSON.parse(readFileSync(new URL('../rules/card-qa.json', root), 'utf8')) as {
  entries: { id: string; cardNumbers: string[] }[]
}
for (const q of entries) for (const n of q.cardNumbers) qa.set(n, [...(qa.get(n) ?? []), q.id])

// Signals only. A mention can be a condition, a cost or a quoted ability.
const signals: Record<string, RegExp> = {
  阻挡响应: /^【ブロッカー】/,
  取消响应: /^【キャンセル】/,
  标记查询: /【のびしろ】/,
  特征筛选: /〔[^〕]+〕/,
  等级: /本領発揮/,
  次数限制: /ターン\d|ターンに|ファイト中に/,
  费用: /\[|ことで|エネ\d/,
  可选: /よい|まで選/,
  选择: /選|指定/,
  计数: /枚数|種類|同じ数|につき/,
  分支: /以下|なら|場合|いずれ|どちら/,
  抽牌: /引[くきい]/,
  回复: /回復/,
  数值: /[+±-]\d|ATK|DEF/,
  移至休息室: /控え室に/,
  回手: /手札に/,
  充能: /エネルギーに/,
  登场: /メンバーに|エントリーに/,
  退场区放置: /リタイアに/,
  设置: /セットし|セットす|セットさ/,
  牌堆操作: /デッキの(上|下)|シャッフル|デッキに/,
  查看公开: /見る|見て|公開|見せ|めく/,
  横置重置: /【レスト】|【スタンド】/,
  重置指定成员: /メンバーから[^。]{0,20}枚(?:まで)?選び、【スタンド】(?:する|し、|して)/,
  重置全体成员: /メンバーをすべて【スタンド】する/,
  成员自身重置: /^【自】【メンバー】.*このキャラを【スタンド】する/,
  伤害: /ダメージ/,
  攻击支援: /アタック|サポート/,
  限制替代: /できない|されない|代わり|無効|なくなる/,
  能力引用: /得る|発動させ|追加で|失う/,
  延迟: /次の|次に|終了時|終了した時/,
  特殊区域: /裏向き|マーカー|このキャラの下|このカードの下|サプライズ/,
}
const heads: Record<string, string> = {
  スパーク: '闪光',
  永: '持续',
  起: '起动',
  自: '自动',
  ブロッカー: '阻挡',
  キャンセル: '取消',
  のびしろ: '成长标记',
}
const families: [string, RegExp][] = [
  ['抽牌', /^【スパーク】:あなたは\d+枚引く。$/],
  ['回复', /^【スパーク】:あなたは\d+点回復する。$/],
  ['自身本回合强化', /^【スパーク】:このターン中、このキャラを[+±]\d+\/[+±]\d+。$/],
  ['主战位常驻强化', /^【永】:あなたのエントリーを[+±]\d+\/[+±]\d+。$/],
  ['每回合首攻强化', /^【永】:各ターン1回目のアタック中、あなたのエントリーを[+±]\d+\/[+±]\d+。$/],
  ['牌顶横置充能', /^【スパーク】:あなたは自分のデッキの上から\d+枚エネルギーに【レスト】で置く。$/],
  [
    '按退场数移除',
    /^【スパーク】:あなたは相手の、エントリーとメンバーから、あなたのリタイアと同じ枚数選び、控え室に置く。\(選べる限り選ぶ\)$/,
  ],
  ['可选回手', /^【スパーク】:あなたは自分の(メンバー|控え室)から(キャラを)?1枚選び、手札に戻してよい。$/],
  ['可选登场', /^【スパーク】:あなたは自分の(手札|控え室)からキャラを1枚選び、メンバーに置いてよい。$/],
  ['重置伙伴', /^【起】【ターン1】:あなたのパートナーをすべて【スタンド】する。$/],
  [
    '重置成员区',
    /^【スパーク】【本領発揮Lv\d+】:このターンこのキャラが次にアタックした時、あなたは味方のメンバーから1枚選び、【スタンド】する。$/,
  ],
  ['成长标记', /^【のびしろ】(\(今後の成長に期待!\))?$/],
  ['阻挡', /^【ブロッカー】(\(手札から控え室に置くと、味方へのアタック1回のダメージを0にする\))?$/],
  [
    '取消非Re闪光',
    /^【キャンセル】:Reバース以外の【スパーク】(\(手札から控え室に置くと、Reバース以外の【スパーク】を1つ止める\))?$/,
  ],
]
type Group = { ids: Set<string>; titles: Set<string>; example: string }
const exact = new Map<string, Group>(),
  reusable = new Map<string, Group>()
function add(map: Map<string, Group>, key: string, c: Print) {
  const g = map.get(key) ?? { ids: new Set<string>(), titles: new Set<string>(), example: c.cardNumber }
  g.ids.add(c.entityNumber)
  g.titles.add(c.titleIds[0])
  map.set(key, g)
}
const variants = new Map<string, { card: Print; prints: Record<string, string[]> }>()
const entities = new Map<string, Set<string>>()
let total = 0
for (const dir of readdirSync(root).sort()) {
  if (!/^[a-z0-9α]+$/.test(dir)) continue
  for (const card of JSON.parse(readFileSync(new URL(dir + '/cards.json', root), 'utf8')) as Print[]) {
    assert(card.entityNumber && card.titleIds.length === 1 && card.cardNumber)
    const key = JSON.stringify([card.titleIds, card.entityNumber, card.type, card.name, card.effect])
    if (!variants.has(key)) variants.set(key, { card, prints: {} })
    const prints = variants.get(key)!.prints
    assert(!Object.hasOwn(prints, card.cardNumber))
    prints[card.cardNumber] = qa.get(card.cardNumber) ?? []
    total++
    if (!entities.has(card.entityNumber)) entities.set(card.entityNumber, new Set())
    entities.get(card.entityNumber)!.add((card.effect || '').normalize('NFKC').replace(/\s/g, ''))
  }
}
// Preserve literal names and whole traits before NFKC and whitespace removal.
// A reference may constrain a cost, trigger or count rather than the chosen card.
function restrictionHints(raw: string) {
  const names = [...raw.matchAll(/《([^《》\n]+)》/gu)].map((m) => m[1])
  const attributes = [...raw.matchAll(/〔([^〔〕\n]+)〕/gu)].map((m) => m[1])
  const stats = raw.match(/(?:コスト|ATK|DEF)\s*[０-９0-9]+(?:以上|以下|より大きい|より小さい|未満)?/gu) ?? []
  if (!names.length && !attributes.length && !stats.length) return undefined
  return { names, attributes, stats }
}
const rows = Array.from(variants.values(), ({ card, prints }) => {
  const { entityNumber: id, type, name, effect } = card
  const original = (effect || '').replace(/\r/g, '').trim()
  const flags: string[] = []
  if (entities.get(id)!.size > 1) flags.push('同实体异文')
  if (/使用できません|使用不可|使用することができない/.test(original)) flags.push('核查禁用范围')
  const parts = original
    ? original.split(/\n(?=\s*【(?:スパーク|自|永|起|ブロッカー|キャンセル|のびしろ)】)/).map((raw) => {
        const text = raw.normalize('NFKC').replace(/\s+/g, '')
        const kind = heads[text.match(/^【([^】]+)】/)?.[1] ?? ''] ?? '未识别'
        const family = families.find(([, r]) => r.test(text))?.[0]
        if (kind !== '未识别') add(exact, text, card)
        if (family) add(reusable, family, card)
        const ops = Object.keys(signals).filter((k) => signals[k].test(text))
        const review: string[] = []
        if (kind === '未识别') review.push('区分台词、限制与漏切能力')
        else if (!family) review.push('逐句确认条件、费用、目标与顺序')
        if (/※|使用できません/.test(text)) review.push('核对附注')
        if (!family && /能力|発動させ|追加で|代わり|以下|サプライズ/.test(text))
          review.push('核对嵌套、替代或多步结算')
        const restrictions = restrictionHints(raw)
        if (/[《》〔〕]/u.test(raw.replace(/《[^《》\n]+》|〔[^〔〕\n]+〕/gu, '')))
          review.push('对象括号不配对，按印刷原文复核')
        if (/[｛{][^｛{}｝\n]+[｝}]/u.test(raw)) review.push('非标准花括号，核对卡名或属性')
        if (restrictions) review.push('核对限制所属对象及并且、或者、排除关系')
        return { kind, text, family, ops, restrictions, review }
      })
    : []
  return { title: card.titleIds[0], id, type, name, effect, prints, flags, parts }
})
const frequent = [...exact]
  .filter(([, g]) => g.ids.size >= 10 && g.titles.size >= 2)
  .sort((a, b) => b[1].ids.size - a[1].ids.size)
const codes = new Map(frequent.map(([t], i) => [t, 'T' + (i + 1)]))
const all = rows.flatMap((r) => r.parts)
const count = (pred: (p: (typeof all)[number]) => boolean) =>
  new Set(rows.filter((r) => r.parts.some(pred)).map((r) => r.id)).size
assert.equal(
  rows.reduce((n, r) => n + Object.keys(r.prints).length, 0),
  total,
)
writeFileSync(
  new URL('effect-map.jsonl', out),
  rows
    .map((r) => JSON.stringify({ ...r, parts: r.parts.map((p) => ({ ...p, repeat: codes.get(p.text) })) }))
    .join('\n') + '\n',
)
const report = [
  '# 卡效分类统计',
  '',
  '[引擎清单](engine-todo.md) · [逐卡明细](effect-map.jsonl) · npm run effects:audit',
  '',
  total +
    ' 条印刷记录，' +
    entities.size +
    ' 个实体，按系列、实体、类型、名称和原文合并为 ' +
    rows.length +
    ' 行。其中空文本 ' +
    rows.filter((r) => !r.parts.length).length +
    ' 行，同实体异文 ' +
    [...entities.values()].filter((v) => v.size > 1).length +
    ' 个实体。',
  '',
  '识别到 ' +
    exact.size +
    ' 种规范化能力。高频组命中 ' +
    count((p) => codes.has(p.text)) +
    ' 个实体，窄匹配模板命中 ' +
    count((p) => !!p.family) +
    ' 个实体。含未识别片段 ' +
    count((p) => p.kind === '未识别') +
    ' 个实体。各列按实体独立去重，可重叠。',
  '',
  '## 窄匹配模板候选',
  '',
  '|族|实体|系列|印刷样例|',
  '|---|---:|---:|---|',
  ...[...reusable]
    .sort((a, b) => b[1].ids.size - a[1].ids.size)
    .map(([k, g]) => '|' + [k, g.ids.size, g.titles.size, g.example].join('|') + '|'),
  '',
  '## 对象限制线索',
  '',
  '逐卡明细的 restrictions 保留原文字段。核对每项限制属于发动条件、费用、目标还是后续判断，禁止直接把同段提及的字段合成筛选条件。各行按实体去重，可重叠。',
  '',
  '|原文线索|实体|筛选规则|',
  '|---|---:|---|',
  '|《卡名》|' +
    count((p) => !!p.restrictions?.names.length) +
    '|完整字段是当前卡名的连续子串，保留内部空格|',
  '|〔属性〕|' + count((p) => !!p.restrictions?.attributes.length) + '|与某一条完整属性精确相等|',
  '|费用、ATK、DEF 数字|' + count((p) => !!p.restrictions?.stats.length) + '|核对比较符、数值来源和判断时点|',
  '',
  '### 对象括号待复核',
  '',
  '|实体编号|印刷号|原因|',
  '|---|---|---|',
  ...rows.flatMap((row) => {
    const reasons = new Set(row.parts.flatMap((part) => part.review.filter((r) => r.includes('括号'))))
    return reasons.size
      ? ['|' + [row.id, Object.keys(row.prints).join('、'), [...reasons].join('；')].join('|') + '|']
      : []
  }),
  '',
  '## 能力与操作线索',
  '',
  '仅统计已识别开头的片段。操作是词面命中，含引用、条件及费用。',
  '',
  '|类别|实体|',
  '|---|---:|',
  ...Object.values(heads).map((k) => '|' + k + '|' + count((p) => p.kind === k) + '|'),
  ...Object.keys(signals).map(
    (k) => '|' + k + '|' + count((p) => p.kind !== '未识别' && p.ops.includes(k)) + '|',
  ),
  '',
  '## 高频组与操作',
  '',
  '至少十个实体且跨两个系列。编号只在本次生成结果中有效。',
  '',
  '|组|实体|候选族或复核|操作线索|样例|文本|',
  '|---|---:|---|---|---|---|',
  ...frequent.map(([t, g]) => {
    const p = all.find((x) => x.text === t)!
    return (
      '|' +
      [
        codes.get(t),
        g.ids.size,
        p.family ?? '待拆解',
        [p.kind, ...p.ops].join('、'),
        g.example,
        t.replaceAll('|', '&#124;'),
      ].join('|') +
      '|'
    )
  }),
  '',
]
writeFileSync(new URL('effect-summary.md', out), report.join('\n'))
console.log(report.slice(4, 7))
