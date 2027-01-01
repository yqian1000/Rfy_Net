import {thPrints} from './th-catalog.ts'
import { supportsEffects } from './va-catalog.ts'
import { readFileSync, readdirSync } from 'node:fs'
import { db } from './store.ts'
import { belongsToPool } from './pool.ts'
import { importDecklog } from './decklog.ts'
import { attributes, sync } from './attributes.ts'
import { validEntries } from '@rfy/contracts'
import { inspectDeck } from '@rfy/deck-rules'

const baseline = JSON.parse(readFileSync(new URL('../rules/baseline.json', import.meta.url), 'utf8'))
const restrictions: import('@rfy/contracts').Limits['restrictions'] = baseline.legacyRestrictionsApproved
  ? JSON.parse(readFileSync(new URL('../rules/deck-special-restrictions.json', import.meta.url), 'utf8'))
      .maxCopiesPerCardType
  : []
function limits(title: string) {
  const { mainDeck, partners, maxRebirth, maxSameName } = baseline
  return {
    mainDeck,
    partners,
    maxRebirth,
    maxSameName,
    restrictions: restrictions.filter((r) => r.titleId === title),
  }
}

const root = new URL('../data/', import.meta.url)
const {
  titles,
}: {
  titles: {
    titleid: string
    seriesName: string
    seriesIds: string[]
    extraCardsNumber: string[]
  }[]
} = JSON.parse(readFileSync(new URL('../rules/title-series-card-map.json', import.meta.url), 'utf8'))
const catalog: import('./types.ts').Catalog = new Map()
const pools = new Map<string, Map<string, import('./types.ts').PoolCard>>()
const types = ['Character', 'Rebirth', 'Partner']
for (const dir of readdirSync(root)) {
  if (!/^[a-z0-9α]+$/.test(dir)) continue
  for (const row of JSON.parse(readFileSync(new URL(dir + '/cards.json', root), 'utf8'))) {
    const { cardNumber: id, name, type, cost, attack, defense, rarity, effect, imageFile } = row
    const tags = []
    for (const [tag, keyword] of [
      ['block', 'ブロッカー'],
      ['cancel', 'キャンセル'],
      ['spark', 'スパーク'],
    ]) {
      if (new RegExp('^\\s*【' + keyword + '】', 'm').test(effect)) tags.push(tag)
    }
    catalog.set(id, {
      row,
      card: {
        id,
        entityNumber: row.entityNumber,
        name,
        type,
        cost,
        attack,
        defense,
        rarity,
        effect,
        tags,
        attributes: attributes(row),
        image: Boolean(imageFile),
      },
    })
  }
}
const series: import('@rfy/contracts').Series[] = titles.map(
  ({ titleid: id, seriesName: name, seriesIds, extraCardsNumber }) => {
    const extras = new Set(extraCardsNumber)
    const pool = new Map<string, import('./types.ts').PoolCard>()
    for (const { row, card } of catalog.values()) {
      if (belongsToPool(row, id, seriesIds, extras)) pool.set(card.id, card)
    }
    pools.set(id, pool)
    const own = [...pool.values()].filter(
      (c) => catalog.get(c.id)!.row.workId === id && c.image && c.type === 'Character',
    )
    return {
      id,
      automated: ['va', 'dj'].includes(id),
      name,
      rules: limits(id),
      count: pool.size,
      cover: (own.find((c) => c.rarity === 'RRR') || own[0])?.id,
    }
  },
)

series.sort((a, b) => Number(b.automated) - Number(a.automated))
function validStarter(title: string, cards: import('@rfy/contracts').Entry[], id: unknown) {
  if (typeof id !== 'string' || !cards.some(([n]) => n === id)) return false
  const card = pools.get(title)?.get(id)
  return card?.type === 'Character' && card.cost != null && card.cost <= 2
}
const starterError = '请选择卡组中的 2 费及以下成员作为初始参赛卡'
db.exec(`CREATE TABLE IF NOT EXISTS decks(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid INTEGER NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  title TEXT NOT NULL, name TEXT NOT NULL, cards TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX IF NOT EXISTS decks_by_user ON decks(uid,updated);
CREATE TRIGGER IF NOT EXISTS deck_created AFTER INSERT ON decks BEGIN
 UPDATE users SET deck_count=deck_count+1 WHERE uid=NEW.uid; END;
CREATE TRIGGER IF NOT EXISTS deck_removed AFTER DELETE ON decks BEGIN
 UPDATE users SET deck_count=deck_count-1 WHERE uid=OLD.uid; END;`)
if (!(db.prepare('PRAGMA table_info(decks)').all() as { name: string }[]).some((c) => c.name === 'disabled'))
  db.exec('ALTER TABLE decks ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0')
if (
  !db
    .prepare('PRAGMA table_info(decks)')
    .all()
    .some((c) => c.name === 'starter')
)
  db.exec('ALTER TABLE decks ADD COLUMN starter TEXT')
db.exec(`CREATE TABLE IF NOT EXISTS deck_matches(
  deck_id INTEGER NOT NULL, version INTEGER NOT NULL, match_id TEXT NOT NULL, uid INTEGER NOT NULL,
  PRIMARY KEY(deck_id, match_id)
) STRICT`)

async function read(req: import('node:http').IncomingMessage) {
  let size = 0
  const parts = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((size += chunk.length) > 32768) {
      req.resume()
      return null
    }
    parts.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString())
  } catch {
    return null
  }
}
export async function decks(
  req: import('node:http').IncomingMessage,
  url: URL,
  uid: number | undefined,
  json: (status: number, data: unknown) => void,
) {
  const { pathname: path, searchParams: params } = url
  if (!uid) return json(401, { error: '请重新登录' })
  if (req.method === 'POST' && path === '/api/decks/import') {
    const body = await read(req)
    if (typeof body?.code !== 'string' || body.code.length > 512)
      return json(400, { error: '请输入 DeckLog 代码或链接' })
    try {
      return json(200, await importDecklog(body.code, catalog, pools, series))
    } catch (error) {
      const err = error as NodeJS.ErrnoException
      return json(422, {
        error: err.code ? '无法启动 DeckLog 导入，请检查服务器浏览器配置。' : err.message,
      })
    }
  }
  if (req.method === 'GET') {
    if (path === '/api/series') return json(200, series)
    if (path === '/api/attributes') {
      const title = params.get('title') || ''
      const pool = pools.get(title)
      if (!pool) return json(404, { error: '系列不存在' })
      await sync(title, catalog)
      return json(
        200,
        [...pool.values()].filter((c) => c.attributes != null).map((c) => [c.id, c.attributes]),
      )
    }
    if (path === '/api/cards') {
      const pool = pools.get(params.get('title') || '')
      return pool
        ? json(
            200,
            [...pool.values()]
              .map((c) => ({ ...c, workId: catalog.get(c.id)?.row.workId }))
              .sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type)),
          )
        : json(404, { error: '系列不存在' })
    }
    if (path === '/api/decks') {
      const list = db
        .prepare(
          'SELECT id,title,name,cards,starter,version FROM decks WHERE uid=? ORDER BY updated DESC,id DESC',
        )
        .all(uid)
      return json(
        200,
        list.map((d) => {
          const cards = JSON.parse(String(d.cards))
          const { errors } = inspectDeck(pools.get(String(d.title))!, cards, limits(String(d.title)))
          const unsupportedEffects = (cards as import('@rfy/contracts').Entry[])
            .map(([id]) => id)
            .filter((id) => {
              const card = catalog.get(id)?.card
              return !card || !supportsEffects(card)
            })
          if (!validStarter(String(d.title), cards, d.starter)) errors.push(starterError)
          return { ...d, cards, errors, unsupportedEffects }
        }),
      )
    }
  }
  const id = Number(path.match(/^\/api\/decks\/(\d+)$/)?.[1])
  if (id && req.method === 'DELETE') {
    const result = db
      .prepare('DELETE FROM decks WHERE uid=? AND id=? AND version=?')
      .run(uid, id, Number(params.get('version')))
    return result.changes ? json(200, { ok: true }) : json(409, { error: '卡组已变更，请重新打开列表' })
  }
  if ((req.method === 'POST' && path === '/api/decks') || (id && req.method === 'PUT')) {
    const body = await read(req)
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 48 || !pools.has(body.title) || !validEntries(body.cards, baseline))
      return json(400, { error: '请检查卡组名称、所属系列与卡片数量' })
    const check = inspectDeck(pools.get(body.title)!, body.cards, limits(body.title))
    if (!check.canSave) return json(400, { error: check.errors.join('；') })
    if (!id && !series.find((t) => t.id === body.title)?.automated)
      return json(400, { error: '尚未完成效果' })
    const starter = validStarter(body.title, body.cards, body.starter) ? body.starter : null
    if (!starter) check.errors.push(starterError)
    const cards = JSON.stringify(body.cards)
    if (id && !Number.isSafeInteger(body.version)) return json(400, { error: '版本无效' })
    const result = id
      ? db
          .prepare(
            `UPDATE decks SET name=?,cards=?,starter=?,version=version+1,updated=unixepoch()
      WHERE uid=? AND id=? AND title=? AND version=? RETURNING id,version`,
          )
          .get(name, cards, starter, uid, id, body.title, body.version)
      : db
          .prepare('INSERT INTO decks(uid,title,name,cards,starter) VALUES (?,?,?,?,?) RETURNING id,version')
          .get(uid, body.title, name, cards, starter)
    return result
      ? json(200, { ...result, errors: check.errors })
      : json(409, { error: '卡组已变更，请重新打开列表' })
  }
  return json(404, { error: '接口不存在' })
}

export { read as readBody }

export function practiceDeck(uid: number, id: number, version?: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw Error('请选择卡组')
  const row = db
    .prepare('SELECT title,cards,starter,version,disabled FROM decks WHERE id=? AND uid=?')
    .get(id, uid) as
    | {
        title: string
        starter: string | null
        cards: string
        version: number
        disabled: number
      }
    | undefined
  if (!row) throw Error('卡组不存在')
  if (row.disabled) throw Error('卡组已停用')
  if (version !== undefined && row.version !== version) throw Error('卡组已变更，请重新选择')
  const title = String(row.title),
    cards: import('@rfy/contracts').Entry[] = JSON.parse(String(row.cards))
  const pool = pools.get(title)
  if (!pool) throw Error('系列不存在')
  const { errors } = inspectDeck(pool, cards, limits(title))
  if (errors.length) throw Error(errors.join('；'))
  if (!validStarter(title, cards, row.starter)) throw Error(starterError)
  return cards.flatMap(([number, count]) =>
    Array(count).fill({
      ...pool.get(number)!,
      initial: number === row.starter,
    }),
  )
}

export function inspectSaved(id: number) {
  const row = db
    .prepare('SELECT id,uid,title,name,cards,starter,version,disabled,updated FROM decks WHERE id=?')
    .get(id) as
    | {
        id: number
        uid: number
        title: string
        name: string
        cards: string
        starter: string | null
        version: number
        disabled: number
        updated: number
      }
    | undefined
  if (!row) return null
  const cards = JSON.parse(row.cards) as import('@rfy/contracts').Entry[]
  const pool = pools.get(row.title)
  const errors = pool ? inspectDeck(pool, cards, limits(row.title)).errors : ['系列不存在']
  if (!validStarter(row.title, cards, row.starter)) errors.push(starterError)
  const owner = db.prepare('SELECT username FROM users WHERE uid=?').get(row.uid) as
    { username: string } | undefined
  const references = db
    .prepare('SELECT match_id AS matchId, version FROM deck_matches WHERE deck_id=? ORDER BY match_id')
    .all(id) as { matchId: string; version: number }[]
  return {
    id: row.id,
    uid: row.uid,
    owner: owner?.username ?? '',
    title: row.title,
    name: row.name,
    cards,
    version: row.version,
    disabled: !!row.disabled,
    updated: row.updated,
    errors,
    references,
  }
}

export function cardDetails(id: string) {
  const card = catalog.get(id)?.card
  if (!card) return {}
  const { effect, attributes, rarity, attack, defense, cost } = card
  return { effect:thPrints.get(id)?.effect??effect, attributes, rarity, attack, defense, cost }
}
