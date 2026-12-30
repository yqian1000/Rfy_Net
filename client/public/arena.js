import images from './card-images.js'
import {practice} from './practice.js'
import {api} from './api.js'
import {inspectDeck,copyLimit} from './deck-rules.js'

const $=id=>document.getElementById(id)
const root=$('arena')
const compactEditor=matchMedia('(max-height: 720px), (max-width: 700px)')
function fitFilters(){
  const panel=$('advanced')
  if(panel)panel.open=!compactEditor.matches
}
compactEditor.addEventListener('change',fitFilters)
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const missingArt='/back-sky-reference.png'
const art=(id,alt='',lazy=true)=>{
  const src=Object.hasOwn(images,id)&&images[id] || missingArt
  return `<img ${lazy?'loading="lazy"':''} src="${esc(src)}" alt="${esc(alt)}">`
}
root.addEventListener('error',({target})=>{
  if(target instanceof HTMLImageElement && target.getAttribute('src')!==missingArt) target.src=missingArt
},true)
const paths={
 home:'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
 cards:'M7 5h13v16H7z M4 17 2 4l13-2',
 plus:'M12 4v16M4 12h16',
 back:'M20 12H4m7-7-7 7 7 7',
 fight:'M3 3l5 1 12 12-4 4L4 8zM13 21l8-8M3 21l6-6M16 9l5-5M3 13l8 8',
 rank:'M12 2l9 4v6q-1 6-9 10-8-4-9-10V6zM8 12l3 3 5-6',
 people:'M3 21v-3a6 6 0 0 1 12 0v3M9 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8M16 5q6 3 0 7m1 2q5 1 4 7',
 list:'M4 5h16M4 12h16M4 19h16',
 save:'M4 3h13l4 4v14H3V3zM8 3v6h8V3M8 21v-7h8v7'
}
const icon=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`
const types={Character:'成员卡',Rebirth:'Rebirth 卡',Partner:'伙伴卡'}
let player,series,deck,pool,selected,dirty=false,epoch=0,toastTimer
function checkDeck(){
  return inspectDeck(pool,deck.cards,title(deck.title).rules)
}
function ruleMessage(errors){
  return '卡组不符合构筑规则\n\n'+errors.map(error=>'• '+error).join('\n')
}
export function canLeave(){
  if(!deck || !$('board'))return true
  const {errors}=checkDeck()
  if(!dirty && !errors.length)return true
  const warning=errors.length ? ruleMessage(errors)+'\n\n' : ''
  return confirm(warning+(dirty?'离开将丢失未保存的修改。':'')+'确定离开编辑器？')
}
const title=id=>series.find(t=>t.id===id)
function tip(text){
  const detail=$('detail')
  if(detail?.open){
    $('detailStatus').textContent=text
    return
  }
  $('toast').textContent=text
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>{if($('toast')) $('toast').textContent=''},2800)
}
async function request(path,method='GET',data){
  const res=await api('/api/'+path,method,data,path==='decks/import'?AbortSignal.timeout(10000):undefined)
  if(res.status===401){location.reload();throw Error('请重新登录')}
  const result=await res.json()
  if(!res.ok) throw Error(result.error||'请求未完成')
  return result
}
export function leave(){
  epoch++
  player=deck=pool=selected=null
  dirty=false
  $('account').close()
  root.replaceChildren()
  root.hidden=true
  document.querySelector('main').hidden=false
  document.body.classList.remove('signed')
}
export function enter(user){
  if(player?.uid===user.uid){player=user;return}
  leave()
  player=user
  document.querySelector('main').hidden=true
  document.body.classList.add('signed')
  root.hidden=false
  root.innerHTML=`<header><button class="logo" data-go="home" aria-label="Rebirth for you 首页"><img src="/logo_sp.png" alt="Rebirth for you"></button>
    <nav><button data-go="home">${icon('home')}首页</button><button data-go="hub">${icon('cards')}卡组构筑</button></nav>
    <button id="player"><b>${esc(user.username.slice(0,1))}</b><span>${esc(user.username)}</span></button></header>
    <div id="page"></div><div id="toast" role="status"></div>`
  $('player').onclick=()=>{$('logoutError').textContent='';$('account').showModal()}
  go('home')
}
window.addEventListener('beforeunload',e=>{
  if(dirty || (deck && $('board') && checkDeck().errors.length)){
    e.preventDefault()
    e.returnValue=''
  }
})
root.addEventListener('click',e=>{
  const link=e.target.closest('[data-go]')
  if(link) go(link.dataset.go)
})
function menu(id,label,sub,target,highlight=false){
  return `<button class="mode ${highlight?'primary':''}" ${target?'data-go="'+target+'"':'disabled'}>
  ${icon(id)}<span>${label}<small>${sub}</small></span>${target?'<b>›</b>':'<small>筹备中</small>'}</button>`
}
// Each row is ordered centre, left, right. Keep the three cards together.
const showcaseGroups=[
  ['RE/PR-0003','RE/PR-0004','RE/PR-0005'],
  ['RE/PR-0006','RE/PR-0007','RE/PR-0008'],
  ['RE/PR-0009','RE/PR-0010','RE/PR-0011'],
  ['RE/PR-0012','RE/PR-0013','RE/PR-0014'],
  ['RE/004E-P001','RE/004E-P002','RE/004E-P003'],
  ['RE/004E-P004','RE/004E-P005','RE/004E-P006'],
  ['RE/004E-P007','RE/004E-P008','RE/004E-P009'],
  ['RE/004E-P010','RE/004E-P011','RE/004E-P012'],
  ['RE/PR-0044','RE/PR-0045','RE/PR-0046'],
  ['RE/PR-0047','RE/PR-0048','RE/PR-0049'],
  ['RE/PR-0050','RE/PR-0051','RE/PR-0052'],
  ['RE/PR-0053','RE/PR-0054','RE/PR-0055'],
  ['RE/PR-0059','RE/PR-0060','RE/PR-0061'],
  ['RE/PR-0062','RE/PR-0063','RE/PR-0064'],
  ['RE/PR-0065','RE/PR-0066','RE/PR-0067'],
  ['RE/PR-0068','RE/PR-0069','RE/PR-0070']
]
// One-based row numbers in showcaseGroups. Other rows stay available for later.
const activeShowcaseRows=[1,2,3,4]
const activeShowcaseGroups=activeShowcaseRows.map(row=>showcaseGroups[row-1])
let lastShowcase
function nextShowcase(){
  const choices=activeShowcaseGroups.filter(group=>group!==lastShowcase||activeShowcaseGroups.length===1)
  lastShowcase=choices[Math.floor(Math.random()*choices.length)]
  return lastShowcase.map(id=>art(id,'',false)).join('')
}
function landing(page,hub){
  const menuHtml=`<div class="menus"><div class="eyebrow">RFY NET　 /　 ${hub?'DECK BUILDER':'PLAYER HUB'}</div>
  <h1>${hub?"卡组构筑":"对战大厅"}</h1>
  ${hub ? menu('plus','新建卡组','选择系列，开始构筑','new',true)+menu('list','我的卡组列表','查看和编辑已保存的卡组','list') :
    menu('fight','开始对战','AI 练习 · 无卡片效果','practice',true)+menu('cards','卡组构筑','管理卡组，搭配你的阵容','hub')+menu('rank','天梯匹配','挑战赛季排名')+menu('people','私人房间','与好友进行对战')}
  </div>`
  page.innerHTML=`<section class="landing"><div class="showcase" aria-hidden="true">${nextShowcase()}</div>${menuHtml}</section>`
  const fan=page.querySelector('.showcase')
  // Larger cards may decode later. Start both wings on the same frame.
  Promise.allSettled([...fan.children].map(img=>img.decode())).then(()=>{
    if(fan.isConnected)fan.classList.add('unfolded')
  })
}
function heading(text){
 return `<div class="heading"><button data-go="hub" aria-label="返回卡组构筑">${icon('back')}</button><h1>${text}</h1></div>`
}
async function go(next,source){
  if(!canLeave()) return
  dirty=false
  const stamp=++epoch
  const page=$('page')
  page.onclick=page.onpointerover=page.onkeydown=null
  page.className=next
  for(const button of root.querySelectorAll('nav button')) button.classList.toggle('active',button.dataset.go===(['home','practice'].includes(next)?'home':'hub'))
  root.scrollTo(0,0)
  if(next==='home'||next==='hub')return landing(page,next==='hub')
  page.innerHTML='<p class="waiting">正在加载…</p>'
  try{
    if(next==='practice')return await practice(page,{request,art,esc,tip,active:()=>stamp===epoch})
    series??=await request('series')
    if(stamp!==epoch)return
    if(next==='new'){
      page.innerHTML=`<section class="shelf">${heading('新建卡组')}
        <form class="import" id="decklogForm"><label for="decklog">DeckLog</label>
          <input id="decklog" required maxlength="512" spellcheck="false" placeholder="代码或链接，如 4RXUN">
          <button type="submit" class="primary" id="importDeck">导入</button>
          <div id="importStatus" role="status"></div>
        </form>
        <div class="row"><h2>选择系列 · ${series.length}</h2><input id="searchSeries" type="search" placeholder="搜索系列或代号" aria-label="搜索系列"></div>
        <div class="titles" id="titles"></div></section>`
      const render=()=>{
        const value=$('searchSeries').value.trim().toLowerCase()
        $('titles').innerHTML=series.filter(t=>(t.id+' '+t.name).toLowerCase().includes(value)).map(t=>
          `<button data-title="${esc(t.id)}">${art(t.cover)}<span><small>${esc(t.id.toUpperCase())}</small>${esc(t.name)}</span></button>`).join('')||'没有匹配的系列'
      }
      $('decklogForm').onsubmit=async e=>{
        e.preventDefault()
        const button=$('importDeck'),input=$('decklog'),status=$('importStatus')
        if(button.disabled)return
        button.disabled=input.readOnly=true
        button.setAttribute('aria-busy','true')
        status.textContent='正在读取 DeckLog 公开卡组，请稍候…'
        try{
          const draft=await request('decks/import','POST',{code:input.value.trim()})
          if(stamp!==epoch)return
          if(draft.cachedAt && !confirm('在线读取失败。使用 '+new Date(draft.cachedAt).toLocaleString()+' 的本地缓存导入「'+draft.name+'」？')){
            status.textContent='已取消缓存导入，可重新尝试在线读取。'
            return
          }
          await go('edit',draft)
        }catch(err){
          if(stamp===epoch)status.textContent=err.name==='TimeoutError'?'DeckLog 读取超时，请重试。':err.message
        }finally{
          button.removeAttribute('aria-busy')
          button.disabled=input.readOnly=false
        }
      }
      $('searchSeries').oninput=render
      $('titles').onclick=e=>{
        const id=e.target.closest('[data-title]')?.dataset.title
        if(id)go('edit',{title:id,name:(title(id).name+' 卡组').slice(0,48),cards:[]})
      }
      render()
    }else if(next==='list'){
      const list=await request('decks')
      if(stamp!==epoch)return
      page.innerHTML=`<section class="shelf">${heading('我的卡组列表')}
        <button class="primary" data-go="new">${icon('plus')}新建卡组</button>
        <div class="saved">${list.map((d,i)=>`<article class="${d.errors.length?'invalid':''}"><button data-edit="${i}">${art(d.cards[0]?.[0]||title(d.title)?.cover)}
        <span>${esc(d.name)}<small>${esc(title(d.title)?.name)} · 共 ${d.cards.reduce((a,c)=>a+c[1],0)} 张</small></span></button>
        <div class="deckActions">${d.errors.length?`<button data-errors="${i}" title="${esc(d.errors.join('；'))}">⚠ 不符合规则 · ${d.errors.length} 项</button>`:'<small>符合构筑规则</small>'}
        <button data-remove="${i}">删除</button></div></article>`).join('')||'<p>还没有保存的卡组。点击「新建卡组」选择系列。</p>'}</div></section>`
      for(const b of page.querySelectorAll('[data-errors]')) b.onclick=()=>alert(ruleMessage(list[b.dataset.errors].errors))
      for(const b of page.querySelectorAll('[data-edit]')) b.onclick=()=>go('edit',list[b.dataset.edit])
      for(const b of page.querySelectorAll('[data-remove]')) b.onclick=async()=>{
        const d=list[b.dataset.remove]
        if(!confirm('删除「'+d.name+'」？'))return
        try{await request('decks/'+d.id+'?version='+d.version,'DELETE');if(stamp===epoch){syncCount(-1);go('list')}}
        catch(err){if(stamp===epoch)tip(err.message)}
      }
    }else{
      const cards=await request('cards?title='+encodeURIComponent(source.title))
      if(stamp!==epoch)return
      pool=new Map(cards.map(c=>[c.id,c]))
      const missing=source.cards.filter(([id])=>!pool.has(id))
      if(missing.length){
        const ids=missing.map(([id])=>id).join('、')
        if(!confirm('以下卡片已不在本系列卡池中：'+ids+'。从编辑副本中移除并继续？保存前不会更改原卡组。')){
          return go('list')
        }
        dirty=true
      }
      deck={...source,cards:new Map(source.cards.filter(([id])=>pool.has(id)))}
      if(source.code)dirty=true
      editor(page)
      if(source.code)tip('已导入 '+source.code+'，请检查后保存')
    }
  }catch(err){
    if(stamp===epoch)page.innerHTML=`<div class="shelf">${heading('加载失败')}<p>${esc(err.message)}</p><button data-go="hub">返回卡组构筑</button></div>`
  }
}
function syncCount(n){
  player.deckCount+=n
  $('stats').lastElementChild.querySelector('strong').textContent=player.deckCount
}
function editor(page){
  const ranges=[['attack','攻击力'],['defense','防御力'],['cost','费用']]
  page.innerHTML=`<div class="bar"><button data-go="${deck.id?'list':'new'}" aria-label="返回">${icon('back')}</button>
  <input aria-label="卡组名称" id="deckName" maxlength="48" value="${esc(deck.name)}">
  <span>${esc(title(deck.title).name)}</span><button id="clearDeck">清空</button><button id="save" class="primary">${icon('save')}保存</button></div>
  <div class="workspace">
  <aside id="preview"></aside>
  <section id="board"><div class="row"><strong>主卡组 <span id="total"></span></strong><small id="status"></small></div>
  ${Object.entries(types).map(([type,label])=>`<div class="zone ${type}"><h2>${label}<span id="n${type}"></span></h2><div id="${type}" class="grid"></div></div>`).join('')}
  <p class="instructions">点击卡库中的卡片加入，点击卡组中的卡片移除。</p></section>
  <aside id="library"><form id="filters">
  <div class="row"><input type="search" name="query" aria-label="名字" placeholder="输入名字搜索"><button type="reset">重置</button></div>
  <input type="search" name="cardNumber" aria-label="卡片编号" placeholder="输入卡片编号搜索" autocomplete="off" spellcheck="false">
  <input type="search" name="attribute" aria-label="卡片特征" placeholder="输入特征关键词" autocomplete="off">
  <input type="search" name="effect" aria-label="效果文本" placeholder="输入效果文本关键词" autocomplete="off" spellcheck="false">
  <small id="traitStatus" role="status" hidden></small>
  <details id="advanced" open><summary>数值与能力筛选</summary>
  ${ranges.map(([key,label])=>`<div class="range"><span>${label}</span><input type="number" name="${key}Min" aria-label="最低${label}" placeholder="最小" min="0" inputmode="numeric">–<input type="number" name="${key}Max" aria-label="最高${label}" placeholder="最大" min="0" inputmode="numeric"></div>`).join('')}
  <div class="traits">${[['normal','普通'],['block','阻挡'],['cancel','取消'],['spark','闪光']].map(([v,l])=>`<label><input type="checkbox" name="trait" value="${v}">仅${l}卡</label>`).join('')}</div>
  </details></form>
  <div id="cardTabs" role="tablist" aria-label="卡片类型">${Object.entries(types).map(([key,label])=>`<button type="button" role="tab" id="tab-${key}" aria-controls="results" data-kind="${key}">${label}<span></span></button>`).join('')}</div>
  <div id="results" class="grid" role="tabpanel" tabindex="0"></div></aside>
  </div><dialog id="detail"><form method="dialog"><button class="close" aria-label="关闭">×</button></form><div id="detailStatus" role="status"></div><div id="mobilePreview"></div></dialog>`
  const stamp=epoch
  fitFilters()
  selected=null
  let kind='Character'
  const tabs=[...$('cardTabs').children]
  const byNumber=new Intl.Collator('ja',{numeric:true})
  const compare=(a,b)=>(a.type==='Character'?b.cost-a.cost:0)||byNumber.compare(a.id,b.id)
  const rules=title(deck.title).rules
  function restriction(c){
    const limit=copyLimit(c,rules)
    if(limit==null)return ''
    return limit===0?'禁用':'限 '+limit+' 张'
  }
  function full(c){
    const limit=copyLimit(c,rules)
    if(limit==null)return false
    if(limit===0)return true
    let count=0
    for(const [id,n] of deck.cards)if(pool.get(id).entityNumber===c.entityNumber)count+=n
    return count>=limit
  }
  function tile(c){
    const label=restriction(c)
    const info=c.name+' · '+c.id+(label?' · '+label:'')
    const badge=label?`<span class="limitBadge ${copyLimit(c,rules)===0?'banned':'limited'}">${label}</span>`:''
    return `<button type="button" class="tile" data-card="${esc(c.id)}" title="${esc(info)}" aria-label="${esc(info)}">${art(c.id,c.name)}${badge}</button>`
  }
  let syncState='idle', syncTimer
  const normalize=value=>value.normalize('NFKC').trim().toLowerCase()
  async function fetchTraits(){
    if(stamp!==epoch)return
    syncState='loading'
    filter()
    try{
      const rows=await request('attributes?title='+encodeURIComponent(deck.title))
      if(stamp!==epoch)return
      for(const [id,traits] of rows)if(pool.has(id))pool.get(id).attributes=traits
      if(selected)preview(selected)
    }catch{
      // Keep the local results usable when the remote listing is unavailable.
    }finally{
      if(stamp===epoch){syncState='done';filter()}
    }
  }
  function filter(){
    const values=new FormData($('filters'))
    const term=normalize(values.get('query'))
    const number=normalize(values.get('cardNumber'))
    const attribute=normalize(values.get('attribute'))
    const effect=normalize(values.get('effect'))
    const missing=[...pool.values()].filter(c=>c.type==='Character'&&c.attributes==null).length
    clearTimeout(syncTimer)
    $('traitStatus').hidden=!attribute||!missing
    if(attribute&&missing){
      if(syncState==='idle')syncTimer=setTimeout(fetchTraits,450)
      $('traitStatus').textContent=syncState==='done'
        ? '有 '+missing+' 张角色卡缺少特征数据，结果可能不完整。'
        : '正在补充特征数据，先显示本地结果…'
    }
    const flags=values.getAll('trait')
    const filtered=[...pool.values()].filter(c=>{
      if(number&&!normalize(c.id).includes(number))return false
      if(!normalize(c.name).includes(term))return false
      if(effect&&!normalize(c.effect??'').includes(effect))return false
      if(attribute&&!c.attributes?.some(t=>normalize(t).includes(attribute)))return false
      if(flags.length&&!flags.some(f=>f==='normal'?!c.tags.length:c.tags.includes(f)))return false
      return ranges.every(([k])=>{
        const lo=values.get(k+'Min'), hi=values.get(k+'Max')
        return (!lo&&!hi)||(c[k]!=null&&(!lo||c[k]>=Number(lo))&&(!hi||c[k]<=Number(hi)))
      })
    })
    for(const tab of tabs){
      const active=tab.dataset.kind===kind
      tab.setAttribute('aria-selected',String(active))
      tab.tabIndex=active?0:-1
      tab.querySelector('span').textContent=filtered.filter(c=>c.type===tab.dataset.kind).length
      if(active)$('results').setAttribute('aria-labelledby',tab.id)
    }
    const matches=filtered.filter(c=>c.type===kind).sort(compare)
    $('results').innerHTML=matches.map(tile).join('')||'<p>没有匹配的卡片</p>'
    $('results').scrollTop=0
    if(!$('detail').open && !matches.includes(selected)){
      selected=null
      if(matches.length)preview(matches[0])
      else $('preview').replaceChildren()
    }
  }
  $('filters').oninput=filter
  $('filters').onsubmit=e=>e.preventDefault()
  $('filters').onreset=()=>{kind='Character';queueMicrotask(filter)}
  tabs.forEach((tab,index)=>{
    tab.onclick=()=>{
      if(kind===tab.dataset.kind)return
      kind=tab.dataset.kind
      filter()
    }
    tab.onkeydown=e=>{
      const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[e.key]
      if(next===undefined)return
      e.preventDefault()
      tabs[next].focus()
      tabs[next].click()
    }
  })
  function counts(){
    const n={Character:0,Rebirth:0,Partner:0}
    for(const [id,qty] of deck.cards)n[pool.get(id).type]+=qty
    return n
  }
  function status(){
    const n=counts(),main=n.Character+n.Rebirth
    const {errors}=checkDeck()
    $('total').textContent=main+' / '+title(deck.title).rules.mainDeck
    $('status').classList.toggle('invalid',!!errors.length)
    $('status').title=errors.join('；')
    $('status').textContent=(errors.length?'⚠ 不符合规则':'符合规则')+' · '+(dirty||!deck.id?'未保存':'已保存')
  }
  const stack=new ResizeObserver(entries=>{
    if(stamp!==epoch)return stack.disconnect()
    for(const {target:grid} of entries){
      const target=grid.firstElementChild
      const steps=Number(grid.style.getPropertyValue('--steps'))
      const height=target.offsetHeight
      grid.style.setProperty('--stride',Math.max(0,Math.min(height+3,(grid.clientHeight-height)/Math.max(1,steps)))+'px')
    }
  })
  function board(){
    stack.disconnect()
    const n=counts()
    for(const k of Object.keys(types)){
      const rules=title(deck.title).rules
      $('n'+k).textContent=n[k]+({Character:' 张',Rebirth:' / '+rules.maxRebirth,Partner:' / '+rules.partners})[k]
      $(k).style.setProperty('--steps',Math.max(0,Math.ceil(n[k]/10)-1))
      $(k).innerHTML=[...deck.cards].filter(([id])=>pool.get(id).type===k)
        .sort(([a],[b])=>compare(pool.get(a),pool.get(b))).map(([id,q])=>tile(pool.get(id)).repeat(q)).join('')||'<small>尚未加入'+types[k]+'</small>'
      if(n[k])stack.observe($(k))
    }
    status()
  }
  function preview(c,mobile=false){
    if(!c)return
    selected=c
    const traits=(c.attributes??[]).join(' · ')
    const label=restriction(c)
    const info=(label?label+' · ':'')+c.id+'　'+c.rarity+' · '+types[c.type]
    const html=`${art(c.id,c.name,false)}<h2 title="${esc(c.name)}">${esc(c.name)}</h2><small title="${esc(info)}">${esc(info)}</small>
    <div class="cardTraits" title="${esc(traits)}">${esc(traits)}</div>
    <div class="metrics">${[ranges[2],ranges[0],ranges[1]].map(([k,l])=>`<span>${l}<b>${c[k]??'—'}</b></span>`).join('')}</div>
    <div class="adjust"><button data-delta="-1" aria-label="移除一张" ${deck.cards.has(c.id)?'':'disabled'}>−</button>${full(c)?(copyLimit(c,rules)===0?'禁止投入':'已达到投入上限'):'已加入 '+(deck.cards.get(c.id)||0)+' 张'}<button data-delta="1" aria-label="加入一张" ${full(c)?'disabled':''}>＋</button></div>
    <p>${esc(c.effect||'无效果文本')}</p>`
    $('preview').innerHTML=html
    if(mobile||$('detail').open){
      $('detailStatus').textContent=''
      $('mobilePreview').innerHTML=html
      if(!$('detail').open){
        $('detail').showModal()
        $('detail').scrollTop=0
      }
    }
  }
  function adjust(c,delta){
    const qty=deck.cards.get(c.id)||0
    if(delta>0){
      if(full(c)){
        preview(c)
        return tip(copyLimit(c,rules)===0?'该卡禁止投入卡组':'该卡'+restriction(c)+'，不同版本合并计算')
      }
      const proposed=new Map(deck.cards).set(c.id,qty+delta)
      const check=inspectDeck(pool,proposed,title(deck.title).rules)
      if(!check.canSave)return tip(check.errors.join('；'))
    }else if(!qty)return
    if(qty+delta===0)deck.cards.delete(c.id)
    else deck.cards.set(c.id,qty+delta)
    dirty=true
    board()
    preview(c)
  }
  for(const el of [$('board'),$('results')]){
    el.onpointerover=e=>{
      const b=e.target.closest('[data-card]')
      if(e.pointerType==='mouse'&&b&&selected?.id!==b.dataset.card)preview(pool.get(b.dataset.card))
    }
    el.onclick=e=>{
      const b=e.target.closest('[data-card]')
      if(!b)return
      const c=pool.get(b.dataset.card)
      if(matchMedia('(max-width: 900px), (hover: none)').matches)preview(c,true)
      else adjust(c,el.id==='board'?-1:1)
    }
  }
  for(const el of [$('preview'),$('mobilePreview')])el.onclick=e=>{
    if(e.target.dataset.delta)adjust(selected,Number(e.target.dataset.delta))
  }
  $('deckName').oninput=()=>{dirty=true;status()}
  $('clearDeck').onclick=()=>{
    if(deck.cards.size&&confirm('清空当前卡组的全部卡片？')){
      deck.cards.clear();dirty=true;board();preview(selected)
    }
  }
  $('save').onclick=async()=>{
    const name=$('deckName').value.trim()
    if(!name)return tip('请填写卡组名称')
    const {errors,canSave}=checkDeck()
    if(!canSave)return alert(ruleMessage(errors)+'\n\n请调整后再保存。')
    if(errors.length&&!confirm(ruleMessage(errors)+'\n\n仍要保存为草稿吗？'))return
    const fresh=!deck.id
    const data={name,title:deck.title,version:deck.version,cards:[...deck.cards]}
    $('save').disabled=true
    page.inert=true
    try{
      const saved=await request(fresh?'decks':'decks/'+deck.id,fresh?'POST':'PUT',data)
      if(epoch!==stamp)return
      Object.assign(deck,saved,{name})
      if(fresh)syncCount(1)
      $('deckName').value=name
      dirty=false
      page.querySelector('.bar button').dataset.go='list'
      status()
      tip(saved.errors.length?'已保存为草稿，卡组尚不符合构筑规则':'已保存到我的卡组列表')
    }catch(err){if(stamp===epoch)tip(err.message)}
    finally{page.inert=false;if(stamp===epoch)$('save').disabled=false}
  }
  filter()
  board()
}
