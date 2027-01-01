import type { Card, Board, Frame, Gain, Art } from './board.ts'
type Tile = {
  el: HTMLElement
  seat: number
  zone: string
  angle: number
  defeated: boolean
  dim: boolean
  x: number
  y: number
  w: number
  h: number
  back: boolean
}
type Layout = Map<string, Tile>
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const timing = {
  hold: 1000,
  fade: 120,
  turn: 260,
  shift: 210,
  move: 400,
  draw: 440,
  entry: 560,
}
const afterMotion = () => wait(200)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const who = (seat: number) => (seat ? '对手' : '我方')

async function tween(
  node: Element | null,
  frames: Keyframe[],
  duration: number,
  delay = 0,
  easing = 'ease-in-out',
) {
  if (!node) return
  const animation = node.animate(frames, {
    duration: reduced.matches ? Math.min(duration, 120) : duration,
    delay,
    fill: 'both',
    easing,
  })
  try {
    await animation.finished
  } finally {
    animation.cancel()
  }
}

async function banner(board: HTMLElement, text: string, seat: number) {
  const strip = document.createElement('div')
  strip.className = 'announcement' + (seat ? ' enemy' : '')
  strip.textContent = text
  board.append(strip)
  const distance = reduced.matches ? 0 : 10
  await tween(
    strip,
    [
      { opacity: 0, translate: '0 ' + distance + 'px' },
      { opacity: 1, translate: '0 0' },
    ],
    timing.fade,
    0,
    'ease-out',
  )
  await wait(timing.hold)
  await tween(
    strip,
    [{ opacity: 1 }, { opacity: 0, translate: '0 -' + distance + 'px' }],
    timing.fade,
    0,
    'ease-in',
  )
  strip.remove()
  await afterMotion()
}

function cardAngle(el: Element) {
  return (el.closest('.away') ? 180 : 0) + (el.closest('.rested,.loss,.verticalRe') ? 90 : 0)
}
// Read layout after rotation. Opponent hands and covered energy have no private identifiers.
function capture(board: HTMLElement) {
  const cards: Layout = new Map()
  for (const el of board.querySelectorAll<HTMLElement>('.mat .face,.mat .sleeve,.grip .face,.grip .sleeve')) {
    if (el.parentElement!.closest('.face')) continue
    const seat = el.closest('.away,.rival') ? 1 : 0
    const zone = el.closest('.matZone')?.classList[1] || 'hand'
    const position = el.closest<HTMLElement>('.spread')
    const index = position ? [...position.parentElement!.children].indexOf(position) : 0
    const id =
      el.dataset.inspect ?? el.dataset.cover ?? [seat, zone, position?.dataset.piece ?? index].join('-')
    const angle = cardAngle(el)
    const rect = el.getBoundingClientRect()
    cards.set(id, {
      el,
      seat,
      zone,
      angle,
      defeated: el.classList.contains('defeated'),
      dim: !!el.closest('.rested'),
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      w: angle % 180 ? rect.height : rect.width,
      h: angle % 180 ? rect.width : rect.height,
      back: el.classList.contains('sleeve'),
    })
  }
  return cards
}
function token(card: Tile) {
  const el = document.createElement('div')
  el.className = 'movingCard'
  if (card.back) {
    const back = card.el.cloneNode(true) as HTMLElement
    back.removeAttribute('style')
    el.append(back)
  } else el.append(card.el.firstElementChild!.cloneNode(true))
  return el
}
function pose(c: Tile) {
  return {
    left: c.x + 'px',
    top: c.y + 'px',
    width: c.w + 'px',
    height: c.h + 'px',
    transform: `translate(-50%,-50%) rotate(${c.angle}deg)`,
  }
}
async function fly(board: HTMLElement, from: Tile, to: Tile, delay: number) {
  const flip = from.back !== to.back && !reduced.matches
  const duration =
    flip && to.zone === 'entry'
      ? timing.entry
      : from.zone === to.zone
        ? from.angle === to.angle && !flip
          ? timing.shift
          : timing.turn
        : from.zone === 'stock'
          ? to.zone === 'entry'
            ? timing.entry
            : timing.draw
          : timing.move
  // Keep the real node visible during a rotation or reflow. The opponent's
  // mat has its own half-turn, so its local translation has the opposite sign.
  if (from.el === to.el && from.zone === to.zone && from.back === to.back) {
    const sign = to.el.closest('.away') ? -1 : 1
    const local = (c: Tile, x: number, y: number) => ({
      transform: `translate(${sign * x}px,${sign * y}px) rotate(${c.angle % 180}deg)`,
      filter: `brightness(${c.dim ? 0.82 : 1})`,
    })
    return tween(to.el, [local(from, from.x - to.x, from.y - to.y), local(to, 0, 0)], duration)
  }
  const copy = token(to)
  if (from.defeated) copy.classList.add('defeated')
  board.append(copy)
  const jobs = []
  if (flip) {
    // Rotate both faces together so the flight never stops at the edge-on position.
    const front = token(from).firstElementChild!,
      back = copy.firstElementChild!
    copy.append(front)
    for (const [face, angle] of [
      [front, 0],
      [back, -180],
    ] as const) {
      face.classList.add('flipSide')
      const turn = (degrees: number, lift: number, scale: number) => ({
        transform: `perspective(600px) translateY(${lift}px) scale(${scale}) rotateY(${angle + degrees}deg)`,
      })
      jobs.push(
        tween(
          face,
          [
            turn(0, 0, 1),
            { ...turn(90, -6, 1.08), offset: 0.44 },
            { ...turn(188, -1, 1.01), offset: 0.83 },
            turn(180, 0, 1),
          ],
          duration,
          delay,
        ),
      )
    }
  }
  jobs.push(tween(copy, [pose(from), pose(to)], duration, delay, 'cubic-bezier(.33,0,.22,1)'))
  to.el.style.visibility = 'hidden'
  try {
    await Promise.all(jobs)
  } finally {
    to.el.style.removeProperty('visibility')
    copy.remove()
  }
  if (from.defeated && to.zone === 'retire') {
    await tween(
      to.el,
      [{ filter: 'grayscale(1) brightness(.65)' }, { filter: 'grayscale(0) brightness(1)' }],
      400,
      0,
      'ease-in-out',
    )
  }
}
async function revealHand(board: HTMLElement, origin: HTMLElement, front: Element, opponent: boolean) {
  const rect = origin.getBoundingClientRect()
  const layer = document.createElement('div')
  layer.className = 'vaBurst'
  Object.assign(layer.style, {
    left: rect.left + 'px',
    top: rect.top + 'px',
    width: rect.width + 'px',
    height: rect.height + 'px',
    rotate: cardAngle(origin) + 'deg',
  })
  const back = origin.cloneNode(true) as HTMLElement
  const flip = async (next: Element, scale: number) => {
    const flat = { transform: 'scale(' + scale + ') rotateY(0deg)' },
      edge = { transform: 'scale(' + scale + ') rotateY(90deg)' }
    await tween(layer, [flat, edge], 110)
    layer.replaceChildren(next)
    await tween(layer, [edge, flat], 110)
  }
  const visibility = origin.style.visibility
  board.append(layer)
  origin.style.visibility = 'hidden'
  try {
    const art = front.cloneNode(true) as HTMLElement
    layer.append(art)
    if (reduced.matches) {
      layer.classList.add('handGlow')
      layer.style.filter = chargeGlow
      await wait(400)
      return
    }
    if (opponent) {
      layer.replaceChildren(back)
      await flip(art, 1)
    }
    layer.classList.add('handGlow')
    const up = { transform: 'scale(1.2)', filter: chargeGlow }
    await tween(layer, [{ transform: 'scale(1)' }, up, up], 560)
    Object.assign(layer.style, up)
    if (opponent) await flip(back, 1.2)
    layer.classList.remove('handGlow')
    await tween(layer, [up, { transform: 'scale(1)', filter: 'none' }], 200)
  } finally {
    layer.remove()
    origin.style.visibility = visibility
  }
}
async function gainCard(board: HTMLElement, to: Tile, card: Gain, art: Art) {
  if (!card.id) return
  const holder = document.createElement('div')
  holder.innerHTML = art(card.id, '', false)
  if (holder.firstElementChild) await revealHand(board, to.el, holder.firstElementChild, !!card.seat)
}
async function transition(board: HTMLElement, before: Layout, after: Layout, gain: Gain | false, art: Art, previous: Board, next: Board) {
  const jobs = []
  const enemyHand = [...before.values()].filter((c) => c.zone === 'hand' && c.seat === 1)
  const remaining = [...after.values()].filter((c) => c.zone === 'hand' && c.seat === 1).length
  let stagger = 0
  const added = gain && [...after.values()].findLast((c) => c.seat === gain.seat && c.zone === 'hand')
  for (const [id, to] of after) {
    const prior = previous.players[to.seat]
    // The waiting room renders only its top card. A newly uncovered card didn't move.
    const inPile = prior.waiting.some(c => String(c.key) === id)
    if (inPile && to.zone === 'discard' && !before.has(id)) continue
    const pile = inPile ? before.get(String(prior.waiting.at(-1)?.key)) : undefined
    if (gain && gain.id && to === added && !before.has(id) && !pile) {
      jobs.push(gainCard(board, to, gain, art))
      continue
    }
    if (to.zone === 'stock') continue
    let from = before.get(id) ?? pile
    if (!from) {
      if (to.zone === 'entry') from = before.get(to.seat + '-entry-0')
      if (!from && to.seat && to.zone !== 'hand' && enemyHand.length > remaining) from = enemyHand.pop()
      from ??= before.get(to.seat + '-stock-0')
    }
    if (!from) continue
    if (
      from.zone === to.zone &&
      from.angle === to.angle &&
      from.back === to.back &&
      Math.abs(from.x - to.x) < 1 &&
      Math.abs(from.y - to.y) < 1
    )
      continue
    jobs.push(fly(board, from, to, from.zone === 'stock' && to.zone !== 'entry' ? stagger++ * 55 : 0))
  }
  for (const [id, from] of before) {
    if (
      from.zone !== 'stock' && !after.has(id) &&
      next.players[from.seat].deck > previous.players[from.seat].deck &&
      !next.players[from.seat].waiting.some(c => String(c.key) === id)
    )
      jobs.push(fly(board, from, after.get(from.seat + '-stock-0')!, 0))
  }
  await Promise.all(jobs)
  if (jobs.length) await afterMotion()
}
async function revealOrder(board: HTMLElement, first: number) {
  const layer = document.createElement('div')
  layer.className = 'orderReveal'
  layer.setAttribute('role', 'status')
  layer.innerHTML = `<div class="orderCard">
    <div class="sleeve" aria-hidden="true"></div>
    <div class="orderFace ${first === 0 ? 'first' : 'second'}"><span>你的出牌顺序</span>
      <strong>${first === 0 ? '先攻' : '后攻'}</strong>
    </div>
  </div>`
  board.append(layer)
  const card = layer.firstElementChild!
  try {
    await tween(layer, [{ opacity: 0 }, { opacity: 1 }], 180)
    await wait(450)
    if (!reduced.matches) {
      await tween(
        card,
        [
          { transform: 'rotateY(0deg)' },
          { transform: 'rotateY(90deg) scale(1.1)', offset: 0.48 },
          { transform: 'rotateY(180deg)' },
        ],
        620,
        0,
        'ease-in-out',
      )
    }
    card.classList.add('revealed')
    await wait(timing.hold)
    await tween(layer, [{ opacity: 1 }, { opacity: 0 }], 180)
  } finally {
    layer.remove()
  }
}

async function goTitle(board: HTMLElement) {
  const title = document.createElement('div')
  title.className = 'goTitle'
  title.innerHTML = '<strong>Rebirth <em>GO!</em></strong>'
  board.append(title)
  const quiet = reduced.matches
  await tween(
    title,
    [
      { opacity: 0, scale: quiet ? 1 : 0.68 },
      { opacity: 1, scale: quiet ? 1 : 1.09, offset: 0.69 },
      { opacity: 1, scale: 1 },
    ],
    320,
    0,
    'cubic-bezier(.22,.8,.25,1)',
  )
  await wait(timing.hold)
  await tween(
    title,
    [
      { opacity: 1, scale: 1 },
      { opacity: 0, scale: quiet ? 1 : 1.18 },
    ],
    190,
    0,
    'ease-in',
  )
  title.remove()
  await afterMotion()
}

async function changeDefense(card: Element | null, remaining?: number) {
  const badge = card?.querySelector<HTMLElement>('.def')
  if (!badge || remaining == null) return
  return rollValue(badge, Number(badge.textContent), remaining, true)
}

async function rollValue(badge: Element, start: number, remaining: number, damage = false) {
  if (start === remaining) return
  const hurt = start > remaining
  if (damage) badge.classList.toggle('wounded', hurt)
  const duration = reduced.matches ? 0 : 310
  const begin = performance.now()
  const roll = new Promise<void>((resolve) => {
    function tick() {
      const t = duration ? Math.min(1, (performance.now() - begin) / duration) : 1
      badge.textContent = String(Math.round(remaining + (start - remaining) * (1 - t) ** 2))
      if (t < 1) requestAnimationFrame(tick)
      else resolve()
    }
    tick()
  })
  await Promise.all([
    roll,
    tween(badge, [{ scale: 1 }, { scale: 1.45, filter: 'brightness(1.7)', offset: 0.23 }, { scale: 1 }], 380),
  ])
}

// A shared clock keeps short member arcs and longer partner arcs in sync.
async function supportFlight(board: HTMLElement, origins: Element[], entry: HTMLElement) {
  if (reduced.matches || !origins.length) return
  const layer = document.createElement('canvas')
  layer.className = 'supportFlight'
  layer.setAttribute('aria-hidden', 'true')
  const bounds = board.getBoundingClientRect()
  const ratio = Math.min(2, devicePixelRatio)
  layer.width = Math.ceil(bounds.width * ratio)
  layer.height = Math.ceil(bounds.height * ratio)
  const ctx = layer.getContext('2d')!
  if (!ctx) return
  ctx.scale(ratio, ratio)
  const center = (el: Element) => {
    const r = el.getBoundingClientRect()
    return [r.left + r.width / 2 - bounds.left, r.top + r.height / 2 - bounds.top]
  }
  const [x, y] = center(entry)
  const size = Math.max(4, Math.min(8, entry.offsetWidth * 0.085))
  const paths = origins.map((el, i) => {
    const [sx, sy] = center(el)
    const bend = i === 0 ? (sx < x ? -0.4 : 0.4) : (i - 2) * 0.32
    const arc = Math.abs(sy - y) * bend
    return (t: number) => [sx + (x - sx) * t + 4 * t * (1 - t) * arc, sy + (y - sy) * t]
  })
  function dot(x: number, y: number, r: number, color: string | CanvasGradient) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  function draw(path: (t: number) => number[], t: number) {
    const [cx, cy] = path(t)
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 3.6)
    glow.addColorStop(0, '#ffffb8')
    glow.addColorStop(0.32, '#ffdb16dd')
    glow.addColorStop(1, '#ffae0000')
    dot(cx, cy, size * 3.6, glow)
    for (let j = 36; j > 0; j--) {
      const u = t - j * 0.01
      if (u < 0) continue
      const [px, py] = path(u),
        k = 1 - j / 37
      ctx.globalAlpha = k * 0.85
      dot(px, py, size * k, '#ffcd19')
      dot(px, py, size * k * 0.46, '#fffdb4')
      if (j % 4 === 0) dot(px + Math.sin(j * 4) * size * 1.6, py, size * 0.24, '#fff59a')
    }
    ctx.globalAlpha = 1
    dot(cx, cy, size * 0.85, '#fffec4')
  }
  board.append(layer)
  try {
    await new Promise<void>((resolve) => {
      const start = performance.now()
      function tick(now: number) {
        const t = Math.max(0, Math.min(1, (now - start) / 640))
        ctx.clearRect(0, 0, bounds.width, bounds.height)
        for (const path of paths) draw(path, t * t * (2 - t))
        if (t < 1 && layer.isConnected) requestAnimationFrame(tick)
        else resolve()
      }
      requestAnimationFrame(tick)
    })
  } finally {
    layer.remove()
  }
}

const chargeGlow = 'brightness(1.25) drop-shadow(0 0 10px #ffdc37)'

async function strike(board: HTMLElement, frame: Frame, defeated: boolean, before: Layout) {
  const blocked = frame.kind === 'blocked'
  const slot = blocked ? frame.target.slot : Number(frame.target)
  const side = frame.actor ? '.away' : '.mine'
  const source = board.querySelector<HTMLElement>(side + ' .entry .face')
  const target = board.querySelector<HTMLElement>((frame.actor ? '.mine' : '.away') + ' .entry .face')
  const support = board
    .querySelectorAll<HTMLElement>(side + ' .member')
    [slot]?.querySelector<HTMLElement>('.face')
  if (!source || !target || !support) return
  const attacker = frame.players[frame.actor].entry
  const defender = frame.players[1 - frame.actor]
  const mat = source.closest('.mat')
  if (!mat || !attacker || !defender.entry) return
  const pa = blocked ? frame.target.pa : frame.kind === 'pa'
  const origins = [support]
  if (pa) {
    // Only partners rotated by this attack paid its cost.
    for (const card of frame.players[frame.actor].energy) {
      if (card.type === 'Partner' && card.rest && before.get(String(card.key))?.dim === false)
        origins.push(mat.querySelector<HTMLElement>(`.power [data-piece="${card.key}"] .face`)!)
    }
  }
  const src = source.getBoundingClientRect(),
    dst = target.getBoundingClientRect()
  const bounds = board.getBoundingClientRect()
  const quiet = reduced.matches
  // Both mats use local coordinates, so forward is always negative Y.
  const reach = Math.max(0, Math.abs(src.top - dst.top) - src.height * 0.62)
  const dx = slot === 2 ? 22 : -22
  const rest = { transform: 'none', filter: 'none' }
  const hit = quiet
    ? rest
    : {
        transform: `translateY(-${reach}px) scale(1.09)`,
        filter: 'brightness(1.24)',
      }
  const amount = document.createElement('div')
  amount.className = 'damageNumber'
  const remainingDefense = Number(target.closest('.entry')?.querySelector('.def')?.textContent ?? defender.entry.defense)
  amount.textContent = '−' + (pa ? remainingDefense : attacker.attack)
  amount.style.left = dst.left + dst.width / 2 - bounds.left + 'px'
  amount.style.top = dst.top + dst.height / 2 - bounds.top + 'px'
  if (blocked && !pa) {
    amount.className = 'blockShield'
    amount.style.width = dst.width + 'px'
    amount.style.height = dst.height + 'px'
    amount.innerHTML =
      '<svg width="100%" height="100%" preserveAspectRatio="none" viewBox="3.5 2.5 93 105" aria-label="阻挡"><path d="M50 4 Q74 17 95 18 Q96 83 50 106 Q4 83 5 18 Q26 17 50 4Z" fill="#36dfff80" stroke="white" stroke-width="3"/><path d="M50 14 L85 26 Q84 76 50 94 Q16 76 15 26Z" fill="#208fff47" stroke="#adffff" stroke-width="2"/><path d="M50 14 V94 Q16 76 15 26Z" fill="#ffffff40"/></svg>'
  }
  const badge = source.querySelector<HTMLElement>('.atk')
  const value = badge?.textContent
  if (pa && badge) badge.textContent = 'P'
  mat.classList.add('striking')
  source.classList.add('lunging')
  try {
    await supportFlight(board, origins.filter(Boolean), source)
    if (!board.isConnected) return
    const charged = {
      transform: quiet ? 'none' : pa ? 'scale(1.3)' : 'scale(1.06)',
      filter: chargeGlow,
    }
    await tween(
      source,
      [rest, { ...charged, offset: 0.84 }, charged],
      pa ? 300 : 160,
      0,
      'cubic-bezier(.2,.7,.35,1)',
    )
    const windup = quiet
      ? [rest, rest]
      : [
          { ...charged, easing: 'cubic-bezier(.18,.7,.22,1)' },
          {
            transform: `translate(${dx}%,24%) rotate(${dx / 4}deg) scale(${pa ? 1.26 : 1.12})`,
            filter: 'drop-shadow(0 9px 7px #001436aa)',
            offset: 0.49,
          },
          {
            transform: `translate(${dx * 1.08}%,26%) rotate(${dx / 4}deg) scale(${pa ? 1.3 : 1.16})`,
            filter: 'brightness(1.28) drop-shadow(0 0 8px #ffd66b)',
            offset: 0.69,
            easing: 'cubic-bezier(.65,0,.9,.5)',
          },
          hit,
        ]

    await Promise.all([
      tween(support, [{ boxShadow: '0 0 20px #ffdd55' }, { boxShadow: 'none' }], 460),
      tween(
        source.querySelector<HTMLElement>('.atk'),
        [{ scale: 1 }, { scale: 1.42, offset: 0.67 }, { scale: 1 }],
        460,
      ),
      tween(source, windup, 460, 0, 'linear'),
    ])
    const recoil = [0, 7, -6, 4, -3, 1, 0].map((x, i) => ({
      transform: quiet ? 'none' : `translate(${x}px,${i === 1 ? 7 : 0}px) rotate(${x * 0.48}deg)`,
      filter: i === 1 ? 'brightness(1.8)' : 'brightness(1)',
    }))
    const receive = async () => {
      await tween(target, recoil, 320, 0, 'linear')
      if (defeated) {
        target.classList.add('defeated')
        await tween(
          target,
          [{ filter: 'grayscale(0) brightness(1)' }, { filter: 'grayscale(1) brightness(.65)' }],
          230,
        )
      }
    }
    board.append(amount)
    await Promise.all([
      tween(
        source,
        [hit, { ...hit, offset: 0.16, easing: 'cubic-bezier(.18,.8,.25,1)' }, rest],
        440,
        0,
        'linear',
      ),
      blocked && !pa
        ? tween(
            amount,
            [
              { opacity: 1 },
              { filter: 'brightness(2)', offset: 0.18 },
              { opacity: 1, offset: 0.65 },
              { opacity: 0 },
            ],
            540,
          )
        : receive(),
      pa ? changeDefense(target, 0) : blocked ? null : changeDefense(target, Math.max(0, defender.entry.defense - defender.damage)),
      blocked && !pa
        ? null
        : tween(
            amount,
            [
              { opacity: 0, scale: 0.65 },
              { opacity: 1, scale: 1.28, offset: 0.18 },
              { opacity: 1, scale: 1, offset: 0.58 },
              { opacity: 0, translate: quiet ? '0 0' : '0 -30px' },
            ],
            560,
            0,
            'ease-out',
          ),
    ])
  } finally {
    if (pa && badge) badge.textContent = value ?? ''
    amount.remove()
    mat.classList.remove('striking')
    source.classList.remove('lunging')
  }
  await afterMotion()
}

async function cancelledCard(board: HTMLElement, card: Card, art: Art) {
  const face = board.querySelector<HTMLElement>(`[data-inspect="${card.key}"]`)
  const copy = document.createElement('div')
  if (!face) {
    copy.className = 'cancelPreview'
    copy.innerHTML = art(card.id, card.name, false)
    board.append(copy)
  }
  try {
    await tween(
      face || copy,
      [
        { filter: 'grayscale(0)' },
        { filter: 'grayscale(1) brightness(.6)', offset: 0.32 },
        { filter: 'grayscale(1) brightness(.6)', offset: 0.67 },
        { filter: 'grayscale(0)' },
      ],
      1050,
    )
  } finally {
    copy.remove()
  }
}

async function activateCard(page: HTMLElement, board: HTMLElement, card: Card) {
  const face = board.querySelector<HTMLElement>(`[data-inspect="${card.key}"]`)
  const side = card.seat ? '.away' : '.mine'
  const fallback = board.querySelector<HTMLElement>(side + ' .discard')
  const owner = card.seat ? '.away' : '.mine'
  const inWaiting = page.querySelector<HTMLElement>(`${owner} .discard`)?.dataset.zone
  const origin =
    face ||
    (card.zone === 'waiting' && inWaiting
      ? fallback
      : board.querySelector<HTMLElement>(card.seat ? '.rival .spread:last-child .sleeve' : '.own .face')) ||
    fallback
  if (card.zone === 'hand' && face) face.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  if (!origin) return
  const rect = origin.getBoundingClientRect()
  if (card.zone === 'hand') {
    const front = page.querySelector<HTMLElement>('.effectReading .reading')?.firstElementChild
    if (front) await revealHand(board, origin, front, !!card.seat)
    return
  }
  const wide = card.type === 'Rebirth'
  const size = Math.min(innerWidth * 0.44, innerHeight * 0.32, Math.max(128, rect.height * 1.45))
  const w = wide ? size : (size * 5) / 7,
    h = wide ? (size * 5) / 7 : size
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  const layer = document.createElement('div')
  layer.className = 'vaBurst'
  const angle = face ? cardAngle(face) : card.seat ? 180 : 0
  layer.style.rotate = angle + 'deg'

  const art = page.querySelector<HTMLElement>('.effectReading .reading')?.firstElementChild
  if (art) layer.append(art.cloneNode(true))
  Object.assign(layer.style, {
    left: x - w / 2 + 'px',
    top: y - h / 2 + 'px',
    width: w + 'px',
    height: h + 'px',
  })
  board.append(layer)
  const visibility = face?.style.visibility
  if (face && art && !reduced.matches) face.style.visibility = 'hidden'
  try {
    const from = {
      transform: `scale(${Math.min(0.94, (angle % 180 ? rect.height : rect.width) / w)})`,
    }
    const up = { transform: 'scale(1)', filter: chargeGlow }
    if (reduced.matches) {
      layer.style.filter = chargeGlow
      await wait(400)
    } else {
      await tween(
        layer,
        [
          { ...from, filter: 'none', easing: 'cubic-bezier(.2,.7,.35,1)' },
          { ...up, offset: 0.32 },
          { ...up, offset: 0.7, easing: 'cubic-bezier(.18,.8,.25,1)' },
          { ...from, filter: 'none' },
        ],
        900,
        0,
        'linear',
      )
    }
  } finally {
    if (face) face.style.visibility = visibility ?? ''
    layer.remove()
  }
}

// Preserve combat damage for the separate hit and cleanup animations.
function rollStats(board: HTMLElement, previous: Board, frame: Frame) {
  const tasks = []
  for (const [seat, p] of frame.players.entries()) {
    const old = previous.players[seat],
      card = p.entry
    if (!card || card.key !== old.entry?.key) continue
    const face = board.querySelector<HTMLElement>((seat ? '.away' : '.mine') + ' .entry .face')
    for (const [key, selector] of [
      ['attack', '.atk'],
      ['defense', '.def'],
      ['cost', '.cost'],
    ] as const) {
      const badge = face?.querySelector<HTMLElement>(selector)
      if (!badge || old.entry[key] === card[key]) continue
      const start = Math.max(0, old.entry[key] - (key === 'defense' ? old.damage : 0))
      const end = Number(badge.textContent)
      if (Number.isFinite(start) && Number.isFinite(end)) tasks.push(rollValue(badge, start, end))
    }
  }
  return Promise.all(tasks)
}

export async function playFrames(
  page: HTMLElement,
  initial: Board,
  frames: Frame[],
  phases: Record<string, string>,
  paint: (frame: Frame) => void,
  active: () => boolean,
  art: Art,
) {
  let previous = initial
  const board = page.querySelector<HTMLElement>('.tabletop')!
  // Older responses combine the back-row move and replacement in one reveal.
  frames = frames.flatMap<Frame>((frame, i, list) => {
    if (frame.kind !== 'reveal') return [frame]
    const prior = list[i - 1] ?? initial
    const seat = frame.target,
      old = prior.players[seat]
    if (!old.entry || !frame.players[seat].members?.some((c) => c?.key === old.entry!.key)) return [frame]
    const players = frame.players.map((p, j) => (j === seat ? { ...p, entry: null, deck: old.deck } : p))
    return [{ ...frame, kind: 'move', players, events: prior.events }, frame]
  })
  for (const [i, frame] of frames.entries()) {
    if (!active()) return
    if (frame.kind === 'flip') {
      const find = () => board.querySelector<HTMLElement>(`[data-inspect="${frame.target}"]`)
      const open = { transform: 'perspective(600px) rotateY(0deg)' }
      const edge = { transform: 'perspective(600px) rotateY(90deg)' }
      if (find() && !reduced.matches) await tween(find(), [open, edge], 240)
      if (!active()) return
      paint(frame)
      await Promise.all([
        rollStats(board, previous, frame),
        find() && !reduced.matches ? tween(find(), [edge, open], 240) : null,
      ])
      previous = frame
      continue
    }
    if (frame.kind === 'openingOrder') {
      // Keep the result out of the seat labels and log until the card flips.
      const start = capture(board)
      paint({ ...frame, first: null, events: previous.events, phase: 'intro' })
      await transition(board, start, capture(board), false, art, previous, frame)
      if (!active()) return
      await revealOrder(board, frame.first!)
    }
    if (frame.kind === 'openingReveal') await goTitle(board)
    if (!active()) return
    if (frame.kind === 'reveal') await banner(board, who(frame.target) + ' · Entry 翻牌', frame.target)
    if (!active()) return
    const turnChanged = frame.turn !== previous.turn
    if (turnChanged) {
      await tween(
        board.querySelector<HTMLElement>('.turnText'),
        [{ opacity: 1 }, { opacity: 0 }],
        160,
        0,
        'ease-in',
      )
      if (!active()) return
    }
    const attacking = ['attack', 'pa', 'blocked'].includes(frame.kind)
    const before = capture(board)
    // The server has already applied damage. Keep the old badge until contact.
    if (attacking || frame.kind === 'cleanup') {
      paint({
        ...frame,
        players: frame.players.map((p, index) => ({
          ...p,
          damage: previous.players[index].damage,
        })),
      })
    } else if (frame.kind === 'openingDraw') paint({ ...frame, phase: 'openingDraw' })
    else paint(frame)
    if (frame.kind === 'gain') {
      const grip = board.querySelector<HTMLElement>(frame.target.seat ? '.rival' : '.own')
      if (grip) grip.scrollLeft = grip.scrollWidth
    }
    await Promise.all([
      rollStats(board, previous, frame),
      transition(board, before, capture(board), frame.kind === 'gain' && frame.target, art, previous, frame),
      turnChanged
        ? tween(
            board.querySelector<HTMLElement>('.turnText'),
            [{ opacity: 0 }, { opacity: 1 }],
            200,
            0,
            'ease-out',
          )
        : null,
    ])
    if (!active()) return
    if(frame.kind==='placementPause'&&!reduced.matches)await wait(200)
    if (frame.kind === 'activate') await activateCard(page, board, frame.target)
    if (frame.kind === 'cancelled') await cancelledCard(board, frame.target, art)
    if (attacking) await strike(board, frame, frames[i + 1]?.kind === 'retire', before)
    if (frame.kind === 'cleanup') {
      await Promise.all(
        frame.players.map((p, index) =>
          changeDefense(
            board.querySelector<HTMLElement>((index ? '.away' : '.mine') + ' .entry .face'),
            p.entry?.defense,
          ),
        ),
      )
    }
    if (!active()) return
    if (turnChanged) await banner(board, who(frame.actor) + '的回合', frame.actor)
    if (!active()) return
    if (frame.phase !== previous.phase && frame.turn && !frame.result)
      await banner(board, who(frame.actor) + '回合 · ' + phases[frame.phase], frame.actor)
    if (!active()) return
    previous = frame
  }
}
