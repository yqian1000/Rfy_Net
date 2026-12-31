import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as web from '../client/public/deck-rules.js'
import * as api from '../server/src/deck-rules.js'

const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8')
const rules = JSON.parse(read('server/rules/baseline.json'))
const limits = JSON.parse(read('server/rules/deck-special-restrictions.json')).maxCopiesPerCardType
test('accepted deck validators stay in sync',()=>{
  assert.equal(read('client/public/deck-rules.js').replaceAll('\r',''),read('server/src/deck-rules.js').replaceAll('\r',''))
})
const pool = new Map(Array.from({length:51},(_,i)=>[i,{name:'C'+i,entityNumber:'E'+i,type:i<8?'Rebirth':'Character'}]))
pool.set('P',{type:'Partner',name:'P'})
pool.set('alt',{...pool.get(8)})
pool.set('ban',{...pool.get(9),effect:'このカードは実際のファイトでは使用できません'})
const full = [...Array.from({length:50},(_,i)=>[i,1]),['P',3]]
function check(cards,save,ok,restrictions=[]){
  const policy = {...rules,restrictions}
  const result = api.inspectDeck(pool,cards,policy)
  assert.deepEqual(web.inspectDeck(new Map(pool),new Map(cards),JSON.parse(JSON.stringify(policy))),result)
  assert.equal(result.canSave,save)
  assert.equal(!result.errors.length,ok)
}
test('complete deck, draft, excess, unknown card, forbidden text and same name',()=>{
  check(full,true,true)
  check(full.slice(1),true,false)
  check([...full,[50,1]],false,false)
  for(const pair of [['P',4],['unknown',1],['ban',1],[8,4]]){
    check([pair,...(pair[0]===8?[['alt',1]]:[])],false,false)
  }
  check([[0,4],[1,4],[2,1]],false,false)
})
test('all approved restrictions count parallel prints together',()=>{
  assert.equal(rules.legacyRestrictionsApproved,true)
  for(const limit of limits){
    const card = {...pool.get(8),entityNumber:limit.entityNumber}
    pool.set('base',card)
    pool.set('parallel',card)
    check([['base',1]],limit.maxCopies>0,false,[limit])
    check([['base',1],['parallel',Math.max(1,limit.maxCopies)]],false,false,[limit])
  }
})
