// Dragging only chooses among legal actions supplied by the server.
import type { Game, Action, Card } from './board.ts'
type Targets = Map<Element, number>
type Drag = {
  card: HTMLElement
  id: number
  x: number
  y: number
  targets: Targets
  ghost?: HTMLElement
}
export function bindDrag(
  table: HTMLElement,
  game: Game,
  begin: () => void,
  drop: (i: number, card: HTMLElement, zone: Element) => void,
) {
  const {
    actions,
    players: [p],
  } = game
  const zones = table.querySelectorAll<HTMLElement>('.mine [data-slot]')
  const sources = new Map<Element, Targets>()
  function bind(el: Element | null, candidates: Action[]) {
    if (!el || !candidates.length) return
    const destinations = new Map()
    for (const action of candidates) {
      const targets =
        action.kind === 'attack'
          ? table.querySelectorAll('.mat .entry')
          : action.kind === 'set'
            ? table.querySelectorAll('.mine .rebirth')
            : [...zones].filter((z) => Number(z.dataset.slot) === action.slot)
      for (const zone of targets) destinations.set(zone, actions.indexOf(action))
    }
    el.classList.add('draggable')
    sources.set(el, destinations)
  }
  for (const c of p.hand as Card[])
    bind(
      table.querySelector(`.own [data-inspect="${c.key}"]`),
      actions.filter((a) => a.card === c.key && ['play', 'set'].includes(a.kind)),
    )
  bind(
    table.querySelector('.mine .entry .face'),
    actions.filter((a) => a.kind === 'move'),
  )
  const front = table.querySelector('.mine .entry .face'),
    enemy = table.querySelector('.away .entry')
  if (front && enemy && actions.some((a) => a.kind === 'attack')) {
    front.classList.add('draggable')
    sources.set(front, new Map([[enemy, -1]]))
  }
  table.querySelectorAll('.mine .member').forEach((z, i) =>
    bind(
      z.querySelector('.face'),
      actions.filter((a) => a.kind === 'attack' && a.slot === i),
    ),
  )
  if (!sources.size) return

  let drag: Drag | null = null,
    ignoreClick = false
  const controller = new AbortController()
  table.addEventListener(
    'click',
    (e) => {
      if (ignoreClick && e.detail) {
        ignoreClick = false
        e.preventDefault()
        e.stopPropagation()
      }
    },
    { capture: true, signal: controller.signal },
  )
  table.addEventListener('dragstart', (e) => e.preventDefault(), {
    signal: controller.signal,
  })
  table.onpointerdown = (e) => {
    if (drag || !e.isPrimary || e.button !== 0 || table.closest('[aria-busy=true]')) return
    ignoreClick = false
    const card = (e.target as Element).closest<HTMLElement>('.draggable')
    if (!card || card.closest('[data-target]') || table.querySelector('dialog[open]')) return
    drag = {
      card,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      targets: sources.get(card)!,
    }
    card.setPointerCapture(e.pointerId)
  }
  function hit(e: PointerEvent) {
    return document.elementFromPoint(e.clientX, e.clientY)?.closest('.matZone')
  }
  table.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return
      begin()
      const { card, targets } = drag
      const ghost = document.createElement('div')
      ghost.className = 'dragGhost'
      ghost.innerHTML = card.innerHTML
      table.append(ghost)
      drag.ghost = ghost
      card.classList.add('dragSource')
      const targetClass = card.closest('.member') ? 'dropCard' : 'dropZone'
      for (const z of targets.keys()) z.classList.add(targetClass)
    }
    drag.ghost.style.left = e.clientX + 'px'
    drag.ghost.style.top = e.clientY + 'px'
    const hover = hit(e)
    for (const z of drag.targets.keys()) z.classList.toggle('dropHere', z === hover)
  }
  function finish(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return
    const { card, targets, ghost } = drag
    drag = null
    if (!ghost) return
    ignoreClick = true
    ghost.remove()
    card.classList.remove('dragSource')
    for (const z of targets.keys()) z.classList.remove('dropZone', 'dropCard', 'dropHere')
    const zone = hit(e)
    if (!zone) return
    const index = targets.get(zone)
    if (e.type === 'pointerup' && index !== undefined) drop(index, card, zone)
  }
  table.onpointerup = table.onpointercancel = table.onlostpointercapture = finish
  return () => {
    controller.abort()
    table.onpointerdown =
      table.onpointermove =
      table.onpointerup =
      table.onpointercancel =
      table.onlostpointercapture =
        null
  }
}
