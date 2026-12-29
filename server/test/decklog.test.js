import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { importDecklog } from '../src/decklog.js'

const rows=JSON.parse(readFileSync(new URL('../data/hp/cards.json',import.meta.url),'utf8'))
const catalog=new Map(rows.map(row=>[row.cardNumber,{row,card:row}]))
const hp={id:'hp',name:'ホロライブプロダクション'}
const load=code=>importDecklog(code,catalog,new Map([['hp',catalog]]),[hp])

test('1UGTBE imports the public Blue Archive list including single copies',async t=>{
  const ba=JSON.parse(readFileSync(new URL('../data/ba/cards.json',import.meta.url),'utf8'))
  const cards=new Map(ba.map(row=>[row.cardNumber,{row,card:row}]))
  const entries=[
    ['001B-031',4],['004B-075',4],['004B-021',4],['003B-001',2],['003B-047',2],
    ['002B-001',1],['002B-026',4],['002B-030',3],['001B-037',4],['004B-019',1],
    ['002B-034',3],['004B-011',1],['004B-025',1],['002B-048',4],['001T-005',3],
    ['004B-060',1],['001B-098',4],['004B-094',4],['002B-P020'],['002B-P020'],['002B-P020']
  ]
  const html='<h2>デッキ名「アズサアライブ」のデッキ</h2><div>作品区分： <span>「ブルーアーカイブ」シリーズ</span></div>'+entries.map(([id,n])=>
    '<div class="card-container card-view"><img class="card-view-item is-select" title="BA/'+id+' : card">'+
    (n?'<span class="num">'+n+'</span>':'')+'</div>').join('')
  t.mock.method(globalThis,'fetch',async()=>new Response(html))
  const d=await importDecklog('1UGTBE',cards,new Map([['ba',cards]]),[{id:'ba',name:'「ブルーアーカイブ 」シリーズ'}])
  assert.equal(d.name,'アズサアライブ')
  assert.equal(d.cards.length,19)
  assert.equal(new Map(d.cards).get('BA/002B-P020'),3)
  assert.deepEqual(d.totals,{Character:42,Rebirth:8,Partner:3})
})

test('4RXUN reads the image once per container and combines the three partners',async t=>{
  const entries=[
    ['003E-002',4],['001B-035',2],['003T-003',2],['003E-026',3],
    ['001B-042',2],['003T-007',2],['001B-001',4],['001B-036',4],
    ['001B-039',2],['001B-053',3],['004T-005',4],['006T-001',4],
    ['003E-020',4],['001B-059',2],['003E-003',4],['001B-114',4],
    ['001B-P001'],['001B-P001'],['001B-P001']
  ]
  const html='<h2>デッキ名「連パン2号」のデッキ</h2><div>作品区分： ホロライブプロダクション</div>'+entries.map(([id,n])=>{
    const title='title="HP/'+id+' : card"'
    return '<div class="card-container card-view"><img class="card-view-item is-select" '+title+'>'+
      '<span class="card-ctrl card-detail" '+title+'></span>'+
      (n?'<span class="num">'+n+'</span>':'')+'</div>'
  }).join('')
  const url='https://decklog.bushiroad.com/view/4RXUN'
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(html))
  await assert.rejects(load('https://example.org/view/4RXUN'),/DeckLog/)
  const draft=await load(' 4rxun ')
  assert.equal(draft.name,'連パン2号')
  assert.equal(draft.title,'hp')
  assert.deepEqual(draft.totals,{Character:42,Rebirth:8,Partner:3})
  assert.equal(new Map(draft.cards).get('HP/001B-P001'),3)
  assert.deepEqual(await load(url),draft)
  assert.equal(fetch.mock.callCount(),1)
  assert.equal(fetch.mock.calls[0].arguments[0],url)
  await assert.rejects(importDecklog('4RXUN',catalog,new Map([['other',catalog]]),
    [{id:'other',name:'其他系列'}]),/导入失败：项目中没有该系列/)
  const incomplete=new Map(catalog)
  incomplete.delete('HP/001B-P001')
  await assert.rejects(importDecklog('4RXUN',incomplete,new Map([['hp',catalog]]),[hp]),
    /导入失败：项目中缺少卡片 HP\/001B-P001/)
  await assert.rejects(importDecklog('4RXUN',catalog,new Map([['hp',incomplete],['other',catalog]]),
    [hp,{id:'other',name:'其他系列'}]),/导入失败：该系列卡池不包含/)
})

test('missing series label cannot be inferred from known cards',async t=>{
  const html='<h2>Deck</h2><div class="card-container card-view"><img class="card-view-item" title="HP/003E-002 : card"></div>'
  t.mock.method(globalThis,'fetch',async()=>new Response(html))
  await assert.rejects(load('NOINFO'),/导入失败：无法读取 DeckLog 卡组所属系列/)
})
