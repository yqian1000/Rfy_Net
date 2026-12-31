import type { Row, Catalog } from './types.ts'
import { readFileSync } from 'node:fs'
import { db } from './store.ts'

const seed = JSON.parse(readFileSync(new URL('../rules/card-attributes.json', import.meta.url), 'utf8'))
db.exec('CREATE TABLE IF NOT EXISTS card_traits (card TEXT PRIMARY KEY, traits TEXT NOT NULL) STRICT')
const cached = new Map(
  db
    .prepare('SELECT * FROM card_traits')
    .all()
    .map((r) => [r.card, JSON.parse(String(r.traits))]),
)
const save = db.prepare('INSERT OR REPLACE INTO card_traits VALUES (?,?)')
const running = new Map()
const clean = (value: string) =>
  value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .trim()
function split(value: unknown) {
  // Array entries are whole traits, including punctuation in band names.
  return (Array.isArray(value) ? value : String(value).split(/[、，,／/]/))
    .map((t) => String(t).trim())
    .filter((t) => t && !/^[-ー－—]$/.test(t))
}
export function attributes(row: Row) {
  const value =
    row.attributes ??
    row.traits ??
    row.attribute ??
    cached.get(row.cardNumber) ??
    seed[row.cardNumber] ??
    seed[row.entityNumber]
  return value == null ? null : split(value)
}

// Read the same text listings as the original data importer. Only cache known card IDs.
async function load(title: string, catalog: Catalog) {
  const params = new URLSearchParams({
    keyword: '',
    'keyword_type[0]': 'all',
    'search_type[0]': 'and',
    expansion: '',
    title,
    card_kind: '',
    cost_s: '',
    cost_e: '',
    atk_s: '',
    atk_e: '',
    def_s: '',
    def_e: '',
    view: 'text',
  })
  const seen = new Set()
  for (let page = 1; page <= 80; page++) {
    if (page > 1) params.set('page', String(page))
    const path = page === 1 ? 'cardsearch' : 'cardsearch_ex'
    const res = await fetch('https://rebirth-fy.com/cardlist/' + path + '?' + params, {
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    })
    if (!res.ok) throw Error('卡表暂时不可用')
    const html = await res.text()
    const blocks = html.split(/<a\b[^>]*\bcardlist-item\b[^>]*>/i).slice(1)
    let added = 0
    for (const block of blocks) {
      const item = block.split('</a>')[0]
      const number = item.match(/<[^>]*\bcardlist-number\b[^>]*>([\s\S]*?)<\//i)
      if (!number) continue
      const id = clean(number[1])
      const record = catalog.get(id)
      if (!record || seen.has(id)) continue
      seen.add(id)
      added++
      const matches = [
        ...item.matchAll(/<dt\b[^>]*>\s*(?:属性|特徴)\s*<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi),
      ]
      if (!matches.length) continue
      const values = matches.flatMap((m) => split(clean(m[1])))
      save.run(id, JSON.stringify(values))
      cached.set(id, values)
      record.card.attributes = attributes(record.row)
    }
    if (!added || blocks.length < 30) break
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
}
export function sync(title: string, catalog: Catalog) {
  if (!running.has(title)) {
    const job = load(title, catalog)
      .catch(() => false)
      .finally(() => {
        setTimeout(() => running.delete(title), 60000).unref()
      })
    running.set(title, job)
  }
  return running.get(title)
}
