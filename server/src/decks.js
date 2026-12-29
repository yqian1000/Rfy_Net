import { readFileSync, readdirSync } from 'node:fs'
import { db } from './store.js'
import { importDecklog } from './decklog.js'
import { attributes, sync } from './attributes.js'
import { inspectDeck } from './deck-rules.js'

const baseline = JSON.parse(readFileSync(new URL('../rules/baseline.json',import.meta.url),'utf8'))
const restrictions = baseline.legacyRestrictionsApproved
  ? JSON.parse(readFileSync(new URL('../rules/deck-special-restrictions.json',import.meta.url),'utf8')).maxCopiesPerCardType
  : []
function limits(title) {
  const {mainDeck,partners,maxRebirth,maxSameName}=baseline
  return {mainDeck,partners,maxRebirth,maxSameName,restrictions:restrictions.filter(r=>r.titleId===title)}
}

const root = new URL('../data/', import.meta.url)
const {titles} = JSON.parse(readFileSync(new URL('../rules/title-series-card-map.json',import.meta.url),'utf8'))
const catalog = new Map()
const pools = new Map()
const types = ['Character','Rebirth','Partner']
for (const dir of readdirSync(root)) {
  if (!/^[a-z0-9α]+$/.test(dir)) continue
  for (const row of JSON.parse(readFileSync(new URL(dir+'/cards.json',root),'utf8'))) {
    const {cardNumber:id, name, type, cost, attack, defense, rarity, effect, imageFile} = row
    const tags = []
    for (const [tag,keyword] of [['block','ブロッカー'],['cancel','キャンセル'],['spark','スパーク']]) {
      if (new RegExp('^\\s*【'+keyword+'】','m').test(effect)) tags.push(tag)
    }
    catalog.set(id,{row,card:{id,entityNumber:row.entityNumber,name,type,cost,attack,defense,rarity,effect,tags,attributes:attributes(row),image:Boolean(imageFile)}})
  }
}
const series = titles.map(({titleid:id,seriesName:name,seriesIds,extraCardsNumber})=>{
  const extras = new Set(extraCardsNumber)
  const pool = new Map()
  for (const {row,card} of catalog.values()) {
    if (seriesIds.includes(row.workId) || row.titleIds.includes(id) || row.isCpSpecial ||
        extras.has(card.id) || extras.has(row.originalNumber) || row.workId==='ex') pool.set(card.id,card)
  }
  pools.set(id,pool)
  const own = [...pool.values()].filter(c=>catalog.get(c.id).row.workId===id && c.image && c.type==='Character')
  return {id,name,rules:limits(id),count:pool.size,cover:(own.find(c=>c.rarity==='RRR') || own[0])?.id}
})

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

function validEntries(cards) {
  if (!Array.isArray(cards) || cards.length>baseline.mainDeck+baseline.partners) return false
  const ids = new Set()
  for (const entry of cards) {
    if (!Array.isArray(entry) || entry.length!==2) return false
    const [id,n] = entry
    if (typeof id!=='string' || ids.has(id) || !Number.isSafeInteger(n) || n<1 || n>baseline.mainDeck) return false
    ids.add(id)
  }
  return true
}
async function read(req) {
  let size=0
  const parts=[]
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    if ((size+=chunk.length)>32768) { req.resume(); return null }
    parts.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(parts).toString()) } catch { return null }
}
export async function decks(req, url, uid, json) {
  const {pathname:path,searchParams:params}=url
  if (!uid) return json(401,{error:'请重新登录'})
  if (req.method==='POST' && path==='/api/decks/import') {
    const body=await read(req)
    if(typeof body?.code!=='string' || body.code.length>512) return json(400,{error:'请输入 DeckLog 代码或链接'})
    try {
      return json(200,await importDecklog(body.code,catalog,pools,series))
    } catch(err) {
      return json(422,{error:err.code?'无法启动 DeckLog 导入，请检查服务器浏览器配置。':err.message})
    }
  }
  if (req.method==='GET') {
    if (path==='/api/series') return json(200,series)
    if (path==='/api/attributes') {
      const title=params.get('title')
      const pool=pools.get(title)
      if(!pool)return json(404,{error:'系列不存在'})
      await sync(title,catalog)
      return json(200,[...pool.values()].filter(c=>c.attributes!=null).map(c=>[c.id,c.attributes]))
    }
    if (path==='/api/cards') {
      const pool=pools.get(params.get('title'))
      return pool ? json(200,[...pool.values()].sort((a,b)=>types.indexOf(a.type)-types.indexOf(b.type))) : json(404,{error:'系列不存在'})
    }
    if (path==='/api/decks') {
      const list=db.prepare('SELECT id,title,name,cards,version FROM decks WHERE uid=? ORDER BY updated DESC,id DESC').all(uid)
      return json(200,list.map(d=>{
        const cards=JSON.parse(d.cards)
        const {errors}=inspectDeck(pools.get(d.title),cards,limits(d.title))
        return {...d,cards,errors}
      }))
    }
  }
  const id=Number(path.match(/^\/api\/decks\/(\d+)$/)?.[1])
  if (id && req.method==='DELETE') {
    const result=db.prepare('DELETE FROM decks WHERE uid=? AND id=? AND version=?').run(uid,id,Number(params.get('version')))
    return result.changes ? json(200,{ok:true}) : json(409,{error:'卡组已变更，请重新打开列表'})
  }
  if ((req.method==='POST' && path==='/api/decks') || (id && req.method==='PUT')) {
    const body=await read(req)
    const name=typeof body?.name==='string' ? body.name.trim() : ''
    if (!name || name.length>48 || !pools.has(body.title) || !validEntries(body.cards)) return json(400,{error:'请检查卡组名称、所属系列与卡片数量'})
    const check=inspectDeck(pools.get(body.title),body.cards,limits(body.title))
    if (!check.canSave) return json(400,{error:check.errors.join('；')})
    const cards=JSON.stringify(body.cards)
    if (id && !Number.isSafeInteger(body.version)) return json(400,{error:'版本无效'})
    const result=id ? db.prepare(`UPDATE decks SET name=?,cards=?,version=version+1,updated=unixepoch()
      WHERE uid=? AND id=? AND title=? AND version=? RETURNING id,version`).get(name,cards,uid,id,body.title,body.version)
      : db.prepare('INSERT INTO decks(uid,title,name,cards) VALUES (?,?,?,?) RETURNING id,version').get(uid,body.title,name,cards)
    return result ? json(200,{...result,errors:check.errors}) : json(409,{error:'卡组已变更，请重新打开列表'})
  }
  return json(404,{error:'接口不存在'})
}

export { read as readBody }

export function practiceDeck(uid,id) {
  let title='ba', cards
  if(id===0) {
    cards=['002S','004S','005SP','006S','007S','008S','009S','010S','011S','012SP','013S','093S','094S','P002PP','P003PP','P004PP']
      .map((suffix,i)=>['BA/004B-'+suffix,i>=13?1:i===10?2:4])
  } else {
    if(!Number.isSafeInteger(id)) throw Error('请选择卡组')
    const row=db.prepare('SELECT title,cards FROM decks WHERE id=? AND uid=?').get(id,uid)
    if(!row) throw Error('卡组不存在')
    title=row.title
    cards=JSON.parse(row.cards)
  }
  const pool=pools.get(title)
  const {errors}=inspectDeck(pool,cards,limits(title))
  if(errors.length) throw Error(errors.join('；'))
  return cards.flatMap(([number,count])=>Array(count).fill(pool.get(number)))
}

export function cardDetails(id) {
  const card=catalog.get(id)?.card
  if(!card)return {}
  const {effect,attributes,rarity}=card
  return {effect,attributes,rarity}
}
