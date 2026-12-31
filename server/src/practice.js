import {randomInt,randomUUID} from 'node:crypto'
import {db} from './store.js'
import {practiceDeck,readBody,cardDetails} from './decks.js'
import {createGame,act,bot,view,concede} from './game.js'

db.exec('CREATE TABLE IF NOT EXISTS practice(uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE, state TEXT NOT NULL) STRICT')

export async function practice(req,uid,json) {
  if(!uid) return json(401,{error:'请重新登录'})
  const body=req.method==='POST'?await readBody(req):null
  const row=db.prepare('SELECT state FROM practice WHERE uid=?').get(uid)
  let g=row && JSON.parse(row.state)
  const frames=[]
  const emit=(kind,target,state=g)=>frames.push({...view(state,0,true),kind,target})
  if(req.method==='POST') {
    try {
      if(body?.start===true) {
        const cards=practiceDeck(uid,body.deck)
        g=createGame([cards,cards],randomInt(2**32))
        g.id=randomUUID()
      } else {
        if(!g || body?.id!==g.id) throw Error('对局已改变，请重新进入')
        if(body.concede===true) concede(g,0,body.version)
        else act(g,0,body.version,body.index,emit,body.payment)
      }
    } catch(err) { return json(400,{error:err.message}) }
    while(!g.result && g.actor===1) act(g,1,g.version,bot(g),emit)
    db.prepare('INSERT OR REPLACE INTO practice(uid,state) VALUES(?,?)').run(uid,JSON.stringify(g))
  } else if(req.method!=='GET') return json(405,{error:'method'})
  if(!g)return json(200,null)
  const snapshot=view(g,0)
  // A public card may leave the table before playback ends. Use only seat-filtered views.
  const ids=new Set(snapshot.starters.map(c=>c.id))
  for(const a of snapshot.actions)if(a.candidate?.id)ids.add(a.candidate.id)
  for(const frame of [...frames,snapshot]){
    if(frame.kind==='activate'){
      ids.add(frame.target.id)
      ids.add(frame.target.effectId)
    }
    for(const p of frame.players){
      for(const c of [p.entry,...(p.entry?.souls||[]),...p.members,...p.energy,...p.rebirth,...p.retire,...p.waiting,
        ...(Array.isArray(p.hand)?p.hand:[])]) if(c?.id&&!c.mask)ids.add(c.id)
    }
  }
  snapshot.details=Object.fromEntries([...ids].map(id=>[id,cardDetails(id)]))
  return json(200,{id:g.id,...snapshot,frames})
}
