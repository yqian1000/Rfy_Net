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
 const divider=page.querySelector('.turnDivider')
 const bar=divider.getBoundingClientRect()
 if(!divider.textContent.includes('第 2 回合')||!divider.textContent.includes('主阶段')||
    bar.top<page.querySelector('.mat.away').getBoundingClientRect().bottom-1||
    bar.bottom>page.querySelector('.mat.mine').getBoundingClientRect().top+1||
    divider.scrollWidth>divider.clientWidth)throw Error('Invalid turn divider')
 if(!state.version){
 function panelPosition(button){
   const mine=page.querySelector('.mine .seatLabel')
   const away=page.querySelector('.away .seatLabel')
   const label=mine.querySelector('.talent')
   if(!!mine.querySelector('.advance')!==button||mine.offsetWidth!==away.offsetWidth||
      mine.offsetHeight!==away.offsetHeight||getComputedStyle(label).textAlign!=='left'||
      label.scrollWidth>label.clientWidth)throw Error('Invalid talent panel '+[mine.offsetWidth,away.offsetWidth,mine.offsetHeight,away.offsetHeight,label.scrollWidth,label.clientWidth,getComputedStyle(label).textAlign,button,!!mine.querySelector('.advance')])
   return [label.offsetLeft,label.offsetTop,mine.offsetWidth,mine.offsetHeight].join(',')
 }
 const position=panelPosition(true)
 await click('.mine .entry .face')
 await click('.cardMenu [data-action]')
 await click('.pileBox[open] [data-activate]')
 if(panelPosition(false)!==position)throw Error('Talent moved during payment')
 await click('[data-cancel]')
 if(panelPosition(true)!==position)throw Error('Talent moved after cancel')
 await click('.mine .entry .face')
 await click('.cardMenu [data-action]')
 await click('.pileBox[open] [data-activate]')
 await click('[data-confirm]')
 for(let i=0;i<120&&page.querySelector('.duel[aria-busy="true"]');i++)await wait(50)
 const saved=await api({})
 if(!saved.prompt||saved.version!==1)throw Error('No pending exchange')
 location.reload()
 }else{
 if(!state.prompt||state.version!==1)throw Error('Invalid resume')
 await click('.pileBox[open] .options button[data-action]')
 for(let i=0;i<120&&page.querySelector('.duel[aria-busy="true"]');i++)await wait(50)
 if(page.querySelector('.duel[aria-busy="true"],.movingCard,.vaBurst')||
    !page.querySelector(`.own [data-inspect="${state.players[0].entry.key}"]`))throw Error('Hand animation did not settle')
 const final=await api({})
 if(final.prompt||final.version!==2||final.players[0].entry.key===state.players[0].entry.key)throw Error('Exchange failed')
 if(location.protocol!=='file:'){
   const loadTurn=async(start,end,index)=>{
     await practice(page,{request:(name,method,data)=>{
       if(name==='decks')return []
       if(data?.index==null)return start
       if(data.index!==index)throw Error('Wrong turn action')
       return end
     },active:()=>true,art:()=>'<span>VA</span>',esc:String,tip:message=>report(message)})
     await click('[data-resume]')
   }
   const [energy,empty,bonus]=await api({turnTest:'energy'})
   const pickedPartner=()=>page.querySelector('.own .picked')?.dataset.card
   await loadTurn(bonus)
   if(pickedPartner()!==String(bonus.players[0].hand[0].key)||!page.querySelector('.bonusPrompt [data-action="0"]'))throw Error('Missing bonus selection')
   await click('.own .picked')
   if(pickedPartner()||page.querySelector('.bonusPrompt button'))throw Error('Bonus selection did not clear')
   await loadTurn(energy)
   const [first,second]=energy.players[0].hand
   if(pickedPartner()!==String(first.key))throw Error('Missing default partner')
   await click('.own .picked')
   if(pickedPartner()||!page.querySelector('.advance'))throw Error('Partner reselected after cancel')
   await click(`.own [data-card="${second.key}"]`)
   if(pickedPartner()!==String(second.key))throw Error('Cannot switch partner')
   await loadTurn(empty)
   if(pickedPartner())throw Error('Unexpected default charge')
   for(const turnTest of ['move','paidMove','attack']){
     const [start,end,index]=await api({turnTest})
     const move=turnTest!=='attack'
     if(turnTest==='paidMove')end.frames=end.frames.filter(f=>!['move','vacate'].includes(f.kind))
     await loadTurn(start,end,index)
     if(move){
       await click('.mine .entry .face')
       await click('[data-move]')
       await click(`.mine .member[data-target="${index}"]`)
       if(turnTest==='paidMove')await click('[data-confirm]')
     }else{
       await click('.mine .member .face')
       await click(`.cardMenu [data-action="${index}"]`)
     }
     let moving=false,banner=false,revealed=false,hit=false,rotated=false
     for(let i=0;i<420&&page.querySelector('.duel[aria-busy="true"]');i++){
       const burst=page.querySelector('.vaBurst')
       if(burst&&getComputedStyle(burst).rotate==='180deg')rotated=true
       if(move){
         const card=page.querySelector(`.mine .member [data-inspect="${start.players[0].entry.key}"]`)
         if(card?.style.visibility==='hidden')moving=true
         if(page.querySelector('.announcement')){
           if(!moving||!card||card.style.visibility==='hidden'||page.querySelector('.mine .entry .face'))throw Error('Early entry banner')
           banner=true
         }
         if(banner&&page.querySelector('.mine .entry .face'))revealed=true
       }else if(page.querySelector('.damageNumber')&&page.querySelector('.away .entry .def')?.getAnimations().length)hit=true
       await wait(25)
     }
     if(move?!revealed:!hit||!rotated)throw Error('Missing animation overlap, orientation or order: '+turnTest)
   }
   const [pending,resolved]=await api({fieldTest:true})
   for(const a of pending.actions)if(a.candidate)delete a.candidate.zone
   let picked=null
   await practice(page,{request:(name,method,data)=>{
     if(name==='decks')return []
     if(data?.index==null)return pending
     picked=data.index
     return resolved
   },active:()=>true,art:()=>'<span>VA</span>',esc:String,tip:message=>report(message)})
   await click('[data-resume]')
   if(page.querySelectorAll('.targetCards button.face').length!==2)throw Error('Missing field choices')
   if(page.querySelector('.targetCards .sourceTag')?.textContent!=='成员区')throw Error('Missing member tag')
   await click('[data-minimize]')
   await click('.away .effectTarget[data-target="1"]')
   if(picked!==null||!page.querySelector('.targetBar .primary'))throw Error('Choice submitted too early')
   await click('[data-expand]')
   await click('[data-minimize]')
   await click('.targetBar .primary')
   if(picked!==1||page.querySelector('.targetBar'))throw Error('Field selection failed')
   for(const responseTest of ['block','cancel']){
     const {pending,result}=await api({responseTest})
     await practice(page,{request:(name,method,data)=>name==='decks'?[]:data?.index==null?pending:result,
       active:()=>true,art:()=>'<span>VA</span>',esc:String,tip:message=>report(message)})
     await click('[data-resume]')
     if(page.querySelector('.targetCards .sourceTag')?.textContent!=='手牌')throw Error('Missing hand tag')
     await click('.pileBox[open] .targetCards button[data-action="0"]')
     if(responseTest==='block'){
       if(!page.querySelector('.duel[aria-busy="true"]'))throw Error('Expected opponent playback')
       for(const [selector,card] of [
         ['.away .entry .face',pending.players[1].entry],
         ['.own .face:not([style*="hidden"])',pending.players[0].hand[1]],
         ['.mine [data-cover]',pending.players[0].energy[0]],
         ['.away .reRow .face',pending.players[1].rebirth[0]]
       ]){
         const el=page.querySelector(selector)
         el.dispatchEvent(new PointerEvent('pointerover',{pointerType:'mouse',bubbles:true}))
         if(page.querySelector('.reader .reading p')?.textContent!=='效果 '+card.id)throw Error('Hover failed '+selector)
       }
     }
     let glow=false,feedback=false
     for(let i=0;i<180&&page.querySelector('.duel[aria-busy="true"]');i++){
       glow||=!!page.querySelector('.handGlow')
       feedback||=responseTest==='block'?!!page.querySelector('.blockShield'):
         getComputedStyle(page.querySelector('.away .entry .face')).filter.includes('grayscale')
       if(page.querySelector('.damageNumber'))throw Error('Blocked damage shown')
       await wait(40)
     }
     if(!glow||!feedback||page.querySelector('.duel[aria-busy="true"]'))throw Error('Missing feedback '+responseTest)
   }
 }
 await report('PASS')
 }
}catch(e){await report(String(e))}
