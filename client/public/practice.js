import {bindDrag} from './drag.js'
import {playFrames} from './motion.js'

export async function practice(page,{request,art,esc,tip,active}) {
  const [decks,saved]=await Promise.all([request('decks'),request('practice')])
  if(!active())return
  let playing=false,menuCard=null
  let g=saved,busy=false,selected=null,energy=null,partner=null
  const phases={standby:'待机阶段',end:'结束阶段',opening:'选择起始角色',bonus:'后攻 · 选择一张伙伴放入能量区',energy:'能量阶段',main:'主阶段',attack:'攻击阶段',finished:'对局结束'}
  let inspected=null,drawer='',pile=null
  const types={Character:'成员卡',Partner:'伙伴卡',Rebirth:'Rebirth 卡'}
  const visible=new Map()
  const back='<span class="sleeve" aria-label="卡背"><b>R</b></span>'
  function face(c,attrs='',cls=''){
    if(!c?.id)return back
    visible.set(c.key,c)
    return `<button class="face ${cls}" data-inspect="${c.key}" aria-label="${esc(c.name)}" ${attrs}>${art(c.id,c.name,false)}</button>`
  }
  function inspect(c){
    if(!c)return '<small>点击卡片查看详情</small>'
    const info=g.details?.[c.id]||{}
    const stats=c.type==='Character'?`<div class="metrics"><span>费用<b>${c.cost}</b></span><span>ATK<b>${c.attack}</b></span><span>DEF<b>${c.defense}</b></span></div>`:''
    return `${art(c.id,c.name,false)}<h2>${esc(c.name)}</h2>
      <small>${esc(c.id)} · ${esc(info.rarity)} · ${types[c.type]}</small>
      <div class="traits">${esc(info.attributes?.join(' · '))}</div>${stats}
      <p>${esc(g.details?(info.effect||'无效果文本'):'请重启服务端以加载卡片资料')}</p>`
  }
  const piles={energy:'能量区',retire:'退场区',waiting:'休息室',rebirth:'Rebirth 区'}
  let payment=null
  function submit(index,keys){
    return send({index,id:g.id,version:g.version,payment:keys})
  }
  function chooseAction(index){
    if(busy||!active())return
    const a=g.actions[index]
    if(!a)return
    closeMenu()
    if(!a.cost)return submit(index)
    const ready=g.players[0].energy.filter(c=>!c.rest)
    const keys=ready.sort((a,b)=>Number(a.type==='Partner')-Number(b.type==='Partner'))
      .slice(0,a.cost).map(c=>c.key)
    if(ready.length===a.cost)return submit(index,keys)
    selected=a.kind==='move'?'move':a.card
    payment={index,cost:a.cost,keys,slot:a.slot}
    render()
  }
  function togglePay(key){
    const card=g.players[0].energy.find(c=>c.key===key&&!c.rest)
    if(!card)return
    show(card)
    const {keys,cost}=payment
    if(keys.includes(key))keys.splice(keys.indexOf(key),1)
    else{
      if(keys.length===cost)keys.shift()
      keys.push(key)
    }
    page.querySelectorAll('[data-pay]').forEach(el=>{
      const picked=keys.includes(Number(el.dataset.pay))
      el.classList.toggle('payPicked',picked)
      el.setAttribute('aria-pressed',String(picked))
    })
    const confirm=page.querySelector('[data-confirm]')
    confirm.disabled=keys.length!==cost
    confirm.textContent=`支付 ${keys.length} / ${cost}`
  }
  function quickActions(){
    if(playing||g.result)return ''
    if(payment){
      const {cost,keys,slot}=payment
      return `<div class="quickActions"><span>${slot<0?'前排':'后排 '+(slot+1)} · 点选能量或伙伴</span>
        <button class="primary" data-confirm>支付 ${keys.length} / ${cost}</button><button data-cancel>取消</button></div>`
    }
    if(energy===null&&partner===null)return ''
    const index=g.actions.findIndex(a=>a.kind==='charge'?a.partner===partner&&a.card===energy:
      a.kind==='bonus'&&a.card===partner)
    return `<div class="quickActions"><button class="primary" data-action="${index}">填充</button></div>`
  }
  function phaseButton(){
    if(playing||g.result||payment||partner!==null||energy!==null)return ''
    const a=g.actions.find(a=>a.kind==='charge'?a.card===energy&&a.partner===partner:['battle','end'].includes(a.kind))
    if(!a)return ''
    const label=a.kind==='charge'?'跳过填充':a.kind==='battle'&&g.turn>1?'攻击阶段':'结束回合'
    return `<button class="primary advance" data-action="${g.actions.indexOf(a)}">${label} ›</button>`
  }
  function field(p){
    function zone(name,caption,body='',pileKey='',slot=null){
      const pileAttr=pileKey?`data-zone="${p.seat}:${pileKey}"`:''
      const target=!payment&&!p.seat&&slot!==null?g.actions.find(a=>a.slot===slot&&
        (selected==='move'?a.kind==='move':a.kind==='play'&&a.card===selected)):null
      const support=!p.seat&&slot>=0&&slot!==null&&g.actions.some(a=>a.kind==='attack'&&a.slot===slot)
      const slotAttr=slot===null?'':`data-slot="${slot}"`
      const destination=!p.seat&&payment&&slot===payment.slot?' pendingSlot':''
      const mark=target?`data-target="${g.actions.indexOf(target)}" tabindex="0" role="button"`:''
      return `<div class="matZone ${name}${destination}${support?' canSupport':''}" ${pileAttr} ${slotAttr} ${mark}>
        <span class="matCaption">${caption}</span>${body}</div>`
    }
    const stack=(key,label)=>{
      const cards=p[key]
      const body=cards.map(c=>key==='retire'?`<div class="loss">${face(c)}</div>`:face(c)).join('')
      return zone(key==='waiting'?'discard':key,label+' '+cards.length+(key==='retire'?'/7':''),body,key)
    }
    const energyCards=p.energy.map(c=>{
      const tile=c.covered?back.replace('class=',`data-cover="${c.key}" class=`):face(c)
      const canPay=payment&&!p.seat&&!c.rest
      const payAttr=canPay?`data-pay="${c.key}" tabindex="0" role="button" aria-label="${esc(c.name)}" aria-pressed="${payment.keys.includes(c.key)}"`:''
      const highlight=canPay&&payment.keys.includes(c.key)?' payPicked':''
      return `<div ${payAttr} class="spread ${highlight}${c.rest?'rested':''}">${tile}</div>`
    }).join('')
    const ready=p.energy.filter(c=>!c.rest)
    const status=`<div class="seatLabel">${p.seat?'对手':'我方'} · ${g.first==null?'准备中':g.first===p.seat?'先攻':'后攻'}${p.seat?'':phaseButton()}</div>`
    const entry=p.entry?face(p.entry):g.phase==='bonus'?back:''
    const caption=p.entry?.type==='Character'?`${p.entry.attack} / ${p.entry.defense} · 伤 ${p.damage}`:'Entry'
    return `<section class="mat ${p.seat?'away':'mine'}">
      ${stack('rebirth','Rebirth')}
      ${zone('entry',caption,entry,'',-1)}
      ${zone('stock','牌库 '+p.deck,back)}
      ${stack('retire','退场')}
      ${p.members.map((c,i)=>zone('member'+(c?.rest?' rested':''),'成员 '+(i+1)+(c?.rest?' 横':''),c?face(c):'','',i)).join('')}
      ${stack('waiting','休息室')}
      ${zone('power',`能量 ${ready.length}/${p.energy.length} · 竖置伙伴 ${ready.filter(c=>c.type==='Partner').length}`,energyCards,'energy')}
      ${status}</section>`
  }
  function show(c){
    if(!c||inspected===c)return
    inspected=c
    page.querySelector('.reading').innerHTML=inspect(c)
  }
  function toggleDrawer(which){
    drawer=drawer===which?'':which
    page.querySelector('.duel').dataset.drawer=drawer
  }
  function showPile(value){
    const [seat,key]=value.split(':')
    pile=value
    const box=page.querySelector('.pileBox')
    const cards=g.players[seat][key]
    box.innerHTML=`<button data-closepile>关闭</button><h2>${seat==='0'?'我方':'对手'} · ${piles[key]} (${cards.length})</h2>
      <div class="options">${cards.map(c=>`<div>${face(c)}<small>${!c.id?'盖放':c.covered?'己方盖放':esc(c.name)}${c.rest?' · 横置':''}</small></div>`).join('')||'暂无卡片'}</div>`
    box.open=true
  }
  function closeMenu(){
    page.querySelector('.menuLift')?.classList.remove('menuLift')
    page.querySelector('.cardMenu')?.remove()
    page.querySelector('.supporting')?.classList.remove('supporting')
  }
  function menu(el,c){
    closeMenu()
    show(c)
    menuCard=c
    const p=g.players[0],slot=p.members.indexOf(c)
    const hand=p.hand.includes(c),entry=p.entry===c
    if(hand)el.classList.add('menuLift')
    const options=['<button data-view>查看</button>']
    const action=(a,label)=>`<button data-action="${g.actions.indexOf(a)}">${label}</button>`
    if(el.closest('.picker'))options.push(action(g.actions.find(a=>a.card===c.key),'选择起始角色'))
    const zone=el.closest('[data-zone]')
    if(zone)options.push(`<button data-list="${zone.dataset.zone}">区域列表</button>`)
    if(!g.result&&(hand||entry||slot>=0)){
      if(hand){
        const move=g.actions.find(a=>a.card===c.key||a.partner===c.key)
        if(move?.kind==='bonus'||move?.kind==='set')options.push(action(move,move.kind==='set'?'放置 · 设置':'放置 · 充能'))
        else options.push(`<button data-place ${move?'':'disabled'}>${[energy,partner].includes(c.key)?'取消放置':'放置'}</button>`)
      }
      if(entry&&p.members.includes(null))options.push(`<button data-move ${g.actions.some(a=>a.kind==='move')?'':'disabled'}>进场 · ${c.cost} 费</button>`)
      for(const a of g.actions.filter(a=>slot>=0&&a.slot===slot&&['attack','pa'].includes(a.kind))){
        el.classList.add('supporting')
        options.push(action(a,a.kind==='pa'?'支援 · 伙伴攻击':'支援 · 普通攻击'))
      }
      options.push('<button disabled title="暂未开放">发动效果</button>')
    }
    const pop=document.createElement('div')
    pop.className='cardMenu'
    pop.innerHTML=options.join('')
    page.querySelector('.duel').append(pop)
    const r=el.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight
    pop.style.left=Math.max(5,Math.min(innerWidth-w-5,r.x+(r.width-w)/2))+'px'
    pop.style.top=Math.max(5,Math.min(innerHeight-h-5,r.top>h+8?r.top-h-5:r.bottom+5))+'px'
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
      pop.animate([{opacity:0,translate:'0 -6px'},{opacity:1,translate:'0 0'}],
        {duration:250,easing:'cubic-bezier(.33,1,.68,1)'})
  }
  function lobby(){
    page.innerHTML=`<section class="shelf"><h1>AI 对战</h1>
    <p>双方使用同一套卡组，分别洗牌。所有卡片均无效果，练习不计战绩。</p>
    <div class="line">${g?'<button data-resume>'+(g.result?'查看上局结果':'继续第 '+g.turn+' 回合')+'</button>':''}
    <select aria-label="练习卡组"><option value="0">预设练习卡组 · BA</option>
    ${decks.map(d=>`<option value="${d.id}" ${d.errors.length?'disabled':''}>${esc(d.name)}${d.errors.length?'（构筑未完成）':''}</option>`).join('')}</select>
    <button class="primary" data-start>开始新对局</button></div></section>`
  }
  function render(){
    const p=g.players[0], actions=g.actions
    const opening=g.phase==='opening'
    visible.clear()
    const starters=opening?actions.map(a=>g.starters.find(c=>c.key===a.card)):[]
    const tiles=p.hand.map(c=>{
      const enabled=actions.some(a=>a.card===c.key||a.partner===c.key)
      const picked=[selected,energy,partner].includes(c.key)
      return `<div class="spread">${face(c,enabled?`data-card="${c.key}"`:'',picked?'picked':enabled?'usable':'')}
        <span>${c.type==='Character'?c.cost+'费':types[c.type]}</span></div>`
    }).join('')
    let controls=''
    if(!playing){
      if(opening)controls='选择后随机决定先后攻'
      if(g.phase==='energy')controls=`已选伙伴 ${+ (partner!==null)}/1 · 非伙伴 ${+ (energy!==null)}/1　点击手牌选择或取消`
      if(g.phase==='main')controls=selected!==null?'点击高亮位置放置，再点空白取消':'点击或拖动手牌、Entry 至目标位置'
      if(g.phase==='attack')controls=actions.length>1?'点击高亮成员或拖至前排普攻':'暂无可支援成员'
      if(payment)controls='金色为已选费用 · 点选可替换或取消'
      if(g.result)controls=`<h2>${g.result.winner===0?'胜利':'败北'} · ${g.result.winner===0?'对方':'我方'}${g.result.reason}</h2><button data-go="practice">返回练习厅</button>`
    }
    const opponent=g.players[1]
    inspected??=starters[0]||p.entry||p.hand[0]
    const picker=opening?`<dialog open class="picker" aria-label="选择起始角色">
      <h2>选择起始角色</h2><small>选择一张费用 ≤ 2 的角色放入 Entry</small>
      <div class="options">${starters.map(c=>`<div>${face(c,`data-card="${c.key}"`)}<b>${c.cost} 费 · ${c.attack} / ${c.defense}</b></div>`).join('')}</div></dialog>`:''
    const scrollLeft=page.querySelector('.own')?.scrollLeft||0
    page.innerHTML=`<div class="duel" aria-busy="${playing}" data-drawer="${drawer}">
      <div class="turnBar"><strong>${g.turn?'第 '+g.turn+' 回合 · ':''}${phases[g.phase]}</strong>
        <button data-drawer="info">卡片详情</button><button data-drawer="log">对局记录</button>
        ${g.turn&&!g.result?'<button data-concede>认输</button>':''}<button data-go="home">保存并返回</button></div>
      <aside class="reader"><div class="panelTitle">卡片详情<button data-drawer="info">收起</button></div>
        <div class="reading">${inspect(inspected)}</div><small>练习模式 · 不发动卡片效果</small></aside>
      <div class="tabletop">
        <div class="grip rival"><small>对手手牌 ${opponent.hand}</small>${Array.from({length:opponent.hand},()=>`<div class="spread">${back}</div>`).join('')}</div>
        ${field(opponent)}${field(p)}
        <div class="controls">${controls||phases[g.phase]}</div>
        <div class="grip own"><small>我方手牌 ${p.hand.length}</small>${tiles}</div>
        ${quickActions()}${picker}<dialog class="cardInfo" aria-label="卡片详情"></dialog><dialog class="pileBox" aria-label="查看区域"></dialog>
      </div>
      <aside class="chronicle"><div class="panelTitle">对局记录<button data-drawer="log">收起</button></div>
        ${g.events.slice().reverse().map(e=>`<p><b>${e.turn} · ${e.seat?'对手':'我方'}</b> ${esc(e.text)}</p>`).join('')||'<small>等待选择起始角色</small>'}</aside>
    </div>`
    page.querySelector('.own').scrollLeft=scrollLeft
    if(pile)showPile(pile)
    if(!playing&&!payment&&['main','attack'].includes(g.phase))
      bindDrag(page.querySelector('.tabletop'),g,closeMenu,chooseAction)
  }
  async function send(data){
    busy=true
    page.querySelector('.duel')?.setAttribute('aria-busy','true')
    let final
    try{
      const {frames=[],...snapshot}=await request('practice','POST',data)
      final=snapshot
      if(!active())return
      payment=selected=energy=partner=pile=inspected=menuCard=null
      drawer=''
      if(!data.start&&frames.length){
        playing=true
        closeMenu()
        page.querySelectorAll('.tabletop dialog').forEach(d=>d.close())
        await playFrames(page,g,frames,phases,frame=>{
          g={...frame,actions:[],starters:[],details:snapshot.details}
          render()
        },active)
      }
    }catch(err){
      if(active())tip(err.message)
      if(final)console.error(err)
    }finally{
      playing=busy=false
      if(active())page.querySelector('.duel')?.setAttribute('aria-busy','false')
      if(final&&active()){g=final;render()}
    }
  }
  page.onpointerover=e=>{
    if(!active()||busy||e.buttons||e.pointerType!=='mouse')return
    const target=e.target.closest('[data-inspect]')
    if(target)show(visible.get(Number(target.dataset.inspect)))
  }
  page.onkeydown=e=>{
    if(!active()||busy)return
    if(e.key==='Escape'){
      if(page.querySelector('.cardMenu'))return closeMenu()
      if(page.querySelector('dialog[open].cardInfo'))return
      payment=selected=pile=null
      drawer=''
      if(page.querySelector('.duel'))render()
    }
    if(['Enter',' '].includes(e.key)&&e.target.matches('[data-target],[data-pay]')){
      e.preventDefault()
      e.target.click()
    }
  }
  page.onclick=e=>{
    if(!active()||busy)return
    const b=e.target.closest('button')
    if(b?.disabled)return
    const d=b?.dataset||{}
    if(payment){
      if('confirm' in d)return submit(payment.index,payment.keys)
      if('cancel' in d){payment=selected=null;return render()}
      const pay=e.target.closest('[data-pay]')
      if(pay)return togglePay(Number(pay.dataset.pay))
      if(!('drawer' in d))return
    }
    const target=e.target.closest('[data-target]')
    if(target)return chooseAction(Number(target.dataset.target))
    if(!e.target.closest('.cardMenu'))closeMenu()
    if('drawer' in d)return toggleDrawer(d.drawer)
    if('closepile' in d){
      pile=null
      return page.querySelector('.pileBox').close()
    }
    if('view' in d){
      closeMenu()
      const dialog=page.querySelector('.cardInfo')
      dialog.innerHTML=`<form method="dialog"><button>关闭</button></form><div class="reading">${inspect(menuCard)}</div>`
      return dialog.showModal()
    }
    if('list' in d){closeMenu();return showPile(d.list)}
    if('move' in d||'place' in d){
      selected='move' in d?'move':menuCard.key
      return render()
    }
    if('card' in d&&['energy','bonus'].includes(g.phase)){
      const key=Number(d.card),c=visible.get(key)
      inspected=c
      if(c.type==='Partner')partner=partner===key?null:key
      else energy=energy===key?null:key
      return render()
    }
    if('inspect' in d)return menu(b,visible.get(Number(d.inspect)))
    const zone=e.target.closest('[data-zone]')
    if(zone)return showPile(zone.dataset.zone)
    if('concede' in d){
      if(confirm('确认认输并结束练习吗？'))return send({id:g.id,version:g.version,concede:true})
      return
    }
    if('resume' in d)return render()
    if('start' in d){
      if(g&&!g.result&&!confirm('新对局会替换当前练习进度，继续吗？'))return
      return send({start:true,deck:Number(page.querySelector('select').value)})
    }
    if('action' in d)return chooseAction(Number(d.action))
    if(selected!==null){selected=null;render()}
  }
  lobby()
}
