const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const timing={hold:1000,fade:120,turn:260,shift:210,move:400,draw:440,entry:560,attack:600}
const afterMotion=()=>wait(200)
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const who=seat=>seat?'对手':'我方'

async function tween(node,frames,duration,delay=0,easing='ease-in-out'){
  const animation=node.animate(frames,{duration:reduced.matches?Math.min(duration,120):duration,
    delay,fill:'both',easing})
  try{await animation.finished}finally{animation.cancel()}
}

async function banner(board,text,seat){
  const strip=document.createElement('div')
  strip.className='announcement'+(seat?' enemy':'')
  strip.textContent=text
  board.append(strip)
  const distance=reduced.matches?0:10
  await tween(strip,[{opacity:0,translate:'0 '+distance+'px'},{opacity:1,translate:'0 0'}],timing.fade,0,'ease-out')
  await wait(timing.hold)
  await tween(strip,[{opacity:1},{opacity:0,translate:'0 -'+distance+'px'}],timing.fade,0,'ease-in')
  strip.remove()
  await afterMotion()
}

// Read layout after rotation. Opponent hands and covered energy have no private identifiers.
function capture(board){
  const cards=new Map()
  for(const el of board.querySelectorAll('.mat .face,.mat .sleeve,.grip .face,.grip .sleeve')){
    const seat=el.closest('.away,.rival')?1:0
    const zone=el.closest('.matZone')?.classList[1]||'hand'
    const position=el.closest('.spread')
    const index=position?[...position.parentElement.children].indexOf(position):0
    const id=el.dataset.inspect??el.dataset.cover??[seat,zone,index].join('-')
    const angle=(el.closest('.away')?180:0)+(el.closest('.rested,.loss')?90:0)
    const rect=el.getBoundingClientRect()
    cards.set(id,{el,seat,zone,angle,x:rect.x+rect.width/2,y:rect.y+rect.height/2,
      w:angle%180?rect.height:rect.width,h:angle%180?rect.width:rect.height,back:el.classList.contains('sleeve')})
  }
  return cards
}
function token(card){
  const el=document.createElement('div')
  el.className='movingCard'
  if(card.back){
    const back=card.el.cloneNode(true)
    back.removeAttribute('style')
    el.append(back)
  }
  else el.innerHTML=card.el.innerHTML
  return el
}
function pose(c){
  return {left:c.x+'px',top:c.y+'px',width:c.w+'px',height:c.h+'px',
    transform:`translate(-50%,-50%) rotate(${c.angle}deg)`}
}
async function fly(board,from,to,delay){
  const flip=from.back!==to.back&&!reduced.matches
  const duration=from.zone===to.zone
    ? (from.angle===to.angle&&!flip?timing.shift:timing.turn)
    : from.zone==='stock'?(to.zone==='entry'?timing.entry:timing.draw):timing.move
  const copy=token(to)
  board.append(copy)
  const jobs=[]
  if(flip){
    // Rotate both faces together so the flight never stops at the edge-on position.
    const front=token(from).firstElementChild,back=copy.firstElementChild
    copy.append(front)
    for(const [face,angle] of [[front,0],[back,-180]]){
      face.classList.add('flipSide')
      const turn=(degrees,lift,scale)=>({
        transform:`perspective(600px) translateY(${lift}px) scale(${scale}) rotateY(${angle+degrees}deg)`})
      jobs.push(tween(face,[turn(0,0,1),{...turn(90,-6,1.08),offset:.44},
        {...turn(188,-1,1.01),offset:.83},turn(180,0,1)],duration,delay))
    }
  }
  jobs.push(tween(copy,[pose(from),pose(to)],duration,delay,'cubic-bezier(.33,0,.22,1)'))
  await Promise.all(jobs)
  copy.remove()
}
async function transition(board,before,after){
  const jobs=[],hidden=[]
  const enemyHand=[...before.values()].filter(c=>c.zone==='hand'&&c.seat===1)
  const remaining=[...after.values()].filter(c=>c.zone==='hand'&&c.seat===1).length
  let stagger=0
  for(const [id,to] of after){
    if(to.zone==='stock')continue
    let from=before.get(id)
    if(!from){
      if(to.zone==='entry')from=before.get(to.seat+'-entry-0')
      if(!from&&to.seat&&to.zone!=='hand'&&enemyHand.length>remaining)from=enemyHand.pop()
      from??=before.get(to.seat+'-stock-0')
    }
    if(!from)continue
    if(from.zone===to.zone&&from.angle===to.angle&&from.back===to.back&&Math.abs(from.x-to.x)<1&&Math.abs(from.y-to.y)<1)continue
    hidden.push(to.el)
    jobs.push(fly(board,from,to,from.zone==='stock'?stagger++*55:0))
  }
  for(const [id,from] of before){
    if(from.zone==='discard'&&!after.has(id))jobs.push(fly(board,from,after.get(from.seat+'-stock-0'),0))
  }
  for(const el of hidden)el.style.visibility='hidden'
  try{await Promise.all(jobs)}finally{for(const el of hidden)el.style.visibility=''}
  if(jobs.length)await afterMotion()
}
async function strike(board,frame){
  const side=frame.actor?'.away':'.mine'
  const source=board.querySelector(side+' .entry .face')
  const target=board.querySelector((frame.actor?'.mine':'.away')+' .entry .face')
  const support=board.querySelectorAll(side+' .member')[frame.target]
  if(!source||!target)return
  await Promise.all([
    tween(support,[{boxShadow:'0 0 20px #ffdd55'}, {boxShadow:'none'}],timing.attack),
    tween(source,[{translate:'0 0'},{translate:'0 8%',offset:.23,easing:'ease-in'},
      {translate:'0 -64%',offset:.46},{translate:'0 -64%',offset:.54,easing:'ease-out'},
      {translate:'0 0'}],timing.attack,0,'linear'),
    tween(target,[{filter:'none',offset:.42},{filter:'brightness(1.7)',offset:.47},
      {filter:'none',offset:.84}],timing.attack,0,'linear')
  ])
  await afterMotion()
}

export async function playFrames(page,initial,frames,phases,paint,active){
  let previous=initial
  for(const frame of frames){
    if(!active())return
    let board=page.querySelector('.tabletop')
    const actor=frame.actor
    if(frame.turn!==previous.turn)await banner(board,who(actor)+'的回合',actor)
    if(!active())return
    if(frame.phase!==previous.phase&&frame.turn&&!frame.result)
      await banner(board,who(actor)+'回合 · '+phases[frame.phase],actor)
    if(!active())return
    if(frame.kind==='reveal'||(frame.kind==='step'&&frame.phase==='bonus')){
      const seat=frame.kind==='reveal'?frame.target:0
      await banner(board,who(seat)+' · Entry 翻牌',seat)
    }
    if(!active())return
    const before=capture(board)
    paint(frame)
    board=page.querySelector('.tabletop')
    await transition(board,before,capture(board))
    if(frame.kind==='attack'||frame.kind==='pa')await strike(board,frame)
    previous=frame
  }
}
