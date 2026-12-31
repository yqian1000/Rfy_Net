import {practice} from '/practice.js'
const page=document.querySelector('#arena')
const api=data=>fetch(location.pathname+'/api',{method:'POST',body:JSON.stringify(data)}).then(r=>r.json())
const report=result=>{document.title=result;return api({result,width:innerWidth,height:innerHeight})}
window.onerror=message=>report(String(message))
window.onunhandledrejection=e=>report(String(e.reason))
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function click(selector){
 for(let i=0;i<60;i++){
 const el=page.querySelector(selector)
 if(el&&!el.disabled){
 el.scrollIntoView({block:'nearest'})
 await wait(80)
 const rect=el.getBoundingClientRect()
 if(!el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)))throw Error('Covered '+selector+' '+JSON.stringify(rect))
 el.click();await wait(120);return
 }
 await wait(40)
 }
 throw Error('Missing '+selector+' '+page.innerText.slice(0,200))
}
try{
 await practice(page,{request:(name,method,data)=>name==='decks'?[]:api(data||{}),active:()=>true,art:()=>'<span>VA</span>',esc:String,tip:message=>report(message)})
 await click('[data-resume]')
 const state=await api({})
 if(!state.va)throw Error('VA disabled')
 if(!state.version){
 await click('.mine .entry .face')
 await click('.cardMenu [data-action]')
 await click('.pileBox[open] [data-activate]')
 await click('[data-cancel]')
 await click('.mine .entry .face')
 await click('.cardMenu [data-action]')
 await click('.pileBox[open] [data-activate]')
 await click('[data-confirm]')
 const saved=await api({})
 if(!saved.prompt||saved.version!==1)throw Error('No pending exchange')
 location.reload()
 }else{
 if(!state.prompt||state.version!==1)throw Error('Invalid resume')
 await click('.pileBox[open] .options button[data-action]')
 const final=await api({})
 if(final.prompt||final.version!==2||final.players[0].entry.key===state.players[0].entry.key)throw Error('Exchange failed')
 await report('PASS')
 }
}catch(e){await report(String(e))}
