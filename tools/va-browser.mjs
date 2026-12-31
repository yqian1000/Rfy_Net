// Isolated browser regression. Only a local test match is exposed.
import {createServer} from 'node:http'
import {readFileSync,existsSync,mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {createGame,act,view,choices} from '../server/src/game.js'
const rows=JSON.parse(readFileSync(new URL('../server/data/va/cards.json',import.meta.url)))
const card=r=>({...r,id:r.cardNumber})
const deck=[...Array(50).fill(card(rows.find(c=>c.type==='Character'&&c.cost<=2))),...rows.filter(c=>c.type==='Partner').slice(0,3).map(card)]
function fixture(){
 const g=createGame([deck,deck],123)
 g.phase='main';g.turn=2
 for(const p of g.players){
   p.entry=p.deck.pop()
   p.hand.push(...p.deck.splice(-2))
   p.energy=p.deck.splice(-5)
 }
 const entry=g.players[0].entry
 const row=rows.find(c=>c.entityNumber==='KGND/001B-037')
 Object.assign(entry,{id:row.cardNumber,name:row.name,cost:row.cost,attack:row.attack,defense:row.defense})
 return g
}
const token=randomUUID()
const files=['practice.js','drag.js','motion.js','style.css','arena.css','theme.css']
if(process.argv.includes('--offline')){
 const match=fixture(),states=[],commands=[]
 const snapshot=()=>JSON.parse(JSON.stringify({...view(match,0),id:'test',details:{}}))
 for(const kind of ['skill','answer']){
   const state=snapshot(),index=state.actions.findIndex(a=>a.kind===kind)
   const payment=kind==='skill'?state.players[0].energy.slice(0,4).map(c=>c.key):undefined
   states.push(state)
   commands.push({index,payment})
   act(match,0,match.version,index,undefined,payment)
 }
 states.push(snapshot())
 const read=f=>readFileSync(new URL('../client/public/'+f,import.meta.url),'utf8')
 const modules=['drag.js','motion.js','practice.js'].map((f,i)=>
   'const '+['bindDrag','playFrames','practice'][i]+'=(()=>{\n'+read(f).replace(/^import .*$/gm,'').replace(/^export /gm,'')+'\nreturn '+['bindDrag','playFrames','practice'][i]+'})()').join('\n')
 const steps=readFileSync(new URL('./va-steps.mjs',import.meta.url),'utf8').split('window.onerror')[1]
 const html=`<!DOCTYPE html><meta charset="utf-8"><style>${files.filter(f=>f.endsWith('.css')).map(read).join('\n')}</style>
 <body class="signed"><main id="arena"></main><script type="module">
 ${modules}
 const page=document.querySelector('#arena'), states=${JSON.stringify(states)},commands=${JSON.stringify(commands)}
 let version=location.hash==='#resume'?1:0
 function api(data){
   if(data.index!==undefined){
     if(data.version!==version||data.index!==commands[version].index||JSON.stringify(data.payment)!==JSON.stringify(commands[version].payment))throw Error('unexpected command')
     version++
   }
   return structuredClone(states[version])
 }
 function report(result){document.title=result;const out=document.createElement('output');out.style='position:fixed;top:0;left:0;background:white;color:black;z-index:9999';out.textContent=result+' '+innerWidth+'×'+innerHeight;document.body.append(out)}
 window.onerror${steps.replace('location.reload()', "location.hash='resume';location.reload()")}
 </script>`
 writeFileSync('va-check.local.html',html)
 process.exit(0)
}
let g=fixture(),done
const server=createServer(async(req,res)=>{
 try{
 const name=req.url.slice(1)
 if(files.includes(name)){
 res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript')
 return res.end(readFileSync(new URL('../client/public/'+name,import.meta.url)))
 }
 if(name===token){
 res.setHeader('Content-Type','text/html; charset=utf-8')
 return res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1">
 <link rel=stylesheet href="/style.css"><link rel=stylesheet href="/arena.css"><link rel=stylesheet href="/theme.css">
 <body class=signed><main id=arena></main><script type=module src="/${token}/test.js"></script>`)
 }
 if(name===token+'/test.js'){
 res.setHeader('Content-Type','text/javascript')
 return res.end(readFileSync(new URL('./va-steps.mjs',import.meta.url)))
 }
 if(name!==token+'/api'||req.method!=='POST'){res.writeHead(404);return res.end()}
 let raw='';for await(const chunk of req)raw+=chunk
 const data=JSON.parse(raw)
 if(data.turnTest){
   const test=fixture(),[p,d]=test.players
   const snapshot=()=>structuredClone({...view(test,0),id:'turn',details:{}})
   if(data.turnTest==='energy'){
     test.phase='bonus'
     const bonus=snapshot()
     test.phase='energy'
     const withPartners=snapshot()
     p.energy.push(...p.hand.splice(0,3))
     return res.end(JSON.stringify([withPartners,snapshot(),bonus]))
   }
   const paid=data.turnTest==='paidMove'
   const kind=paid?'move':data.turnTest
   if(kind==='attack'){
     test.phase='attack'
     p.members[0]=p.deck.pop()
     d.damage=d.entry.defense-1
     Object.assign(d.deck.at(-1),card(rows.find(r=>r.entityNumber==='KGND/001B-021')))
   }else if(paid){
     p.members[0]=p.deck.pop()
     p.energy.length=p.entry.cost+1
   }else p.energy.length=p.entry.cost
   const start=snapshot(),frames=[]
   const index=choices(test).findIndex(a=>a.kind===kind)
   act(test,0,test.version,index,(kind,target,state=test)=>frames.push({...view(state,0,true),kind,target}))
   return res.end(JSON.stringify([start,{...snapshot(),frames},index]))
 }
 if(data.result){
 res.end('{}')
 if(data.result!=='PASS'||g.version!==2||g.pending||g.players[0].energy.filter(c=>c.rest).length!==4||g.players[0].entry.key===49)done(Error(JSON.stringify(data)))
 else done()
 return
 }
 if(data.fieldTest){
   const test=fixture(),[p,d]=test.players
   d.members=[d.deck.pop(),d.deck.pop(),null]
   const row=rows.find(c=>c.entityNumber==='KGND/001B-035')
   Object.assign(p.deck.at(-1),card(row))
   act(test,0,test.version,choices(test).findIndex(a=>a.kind==='move'))
   act(test,0,test.version,0)
   const pending=structuredClone({...view(test,0),id:'field',details:{}})
   act(test,0,test.version,1)
   return res.end(JSON.stringify([pending,{...view(test,0),id:'field',details:{}}]))
 }
 if(data.responseTest){
   const test=fixture(),[d,p]=test.players
   test.actor=1
   const block=data.responseTest==='block'
   const setCard=(c,n)=>Object.assign(c,card(rows.find(r=>r.entityNumber==='KGND/001B-'+n)))
   setCard(d.hand[0],block?'027':'088')
   if(block){
     test.phase='attack'
     p.members[0]=p.deck.pop()
     p.rebirth.push(setCard(p.deck.pop(),'096'))
   }else setCard(p.deck.at(-1),'021')
   act(test,1,test.version,choices(test).findIndex(a=>a.kind===(block?'attack':'move')))
   const pending=structuredClone({...view(test,0),id:'response',details:{}})
   const frames=[]
   act(test,0,test.version,0,(kind,target,state=test)=>frames.push({...view(state,0,true),kind,target}))
   const details=Object.fromEntries([p.entry,...p.rebirth,...d.hand,...d.energy].map(c=>[c.id,{effect:'效果 '+c.id}]))
   return res.end(JSON.stringify({pending,result:{...view(test,0),id:'response',details,frames}}))
 }
 const frames=[]
 if(data.index!==undefined)act(g,0,data.version,data.index,(kind,target,state=g)=>frames.push({...view(state,0,true),kind,target}),data.payment)
 g=JSON.parse(JSON.stringify(g))
 res.end(JSON.stringify({...view(g,0),id:'test',details:{},frames}))
 }catch(e){res.writeHead(500);res.end('error');done(e)}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url='http://127.0.0.1:'+server.address().port+'/'+token
try{
 if(process.argv.includes('--serve')){
 console.log(url)
 await new Promise((r,j)=>{done=e=>e?j(e):r()})
 }else{
 const exe=process.env.VA_BROWSER||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
 if(!exe)throw Error('Set VA_BROWSER to a Chromium executable')
 for(const size of ['1280,900','390,844','844,390']){
 g=fixture()
 const browser=spawn(exe,['--headless','--no-first-run','--disable-background-networking','--disable-gpu','--user-data-dir='+mkdtempSync(join(tmpdir(),'va-check-')),'--window-size='+size,url],{windowsHide:true,stdio:'ignore'})
 let timeout
 try{
 await new Promise((r,j)=>{
 done=e=>e?j(e):r()
 browser.once('error',j);browser.once('exit',code=>j(Error('Browser exited '+code)))
 timeout=setTimeout(()=>j(Error('Browser timeout '+size)),45000)
 })
 console.log('PASS',size)
 }finally{clearTimeout(timeout);browser.kill()}
 }
 }
}finally{server.closeAllConnections();server.close()}
