import { openingChoices } from './board.ts'
import { bindDrag } from './drag.ts'
import { playFrames } from './motion.ts'

import type { Art, Action, Card, Game, Player, Candidate } from './board.ts'
import type { RoomAction } from '@rfy/contracts'
type Services = {
  request: (data: RoomAction) => Promise<Game | null> | Game
  art: Art
  esc: (v: unknown) => string
  tip: (s: string) => void
  active: () => boolean
}
type Payment = {
  cost: number
  index: number
  keys: number[]
  slot?: number
  pa?: boolean
  skill?: boolean
}
type Stat = 'cost' | 'attack' | 'defense'
// Patch the existing table. Stable instance keys keep decoded card images in
// place when adjacent cards leave the hand or a partner enters the energy row.
function patchChildren(parent: Element, next: Element | DocumentFragment) {
  const keyed = new Map<string, Element>()
  for (const child of parent.children)
    if (child.hasAttribute('data-piece')) keyed.set(child.getAttribute('data-piece')!, child)
  let current = parent.firstChild
  for (const fresh of [...next.childNodes]) {
    const key = fresh instanceof Element ? fresh.getAttribute('data-piece') : null
    let node = key ? keyed.get(key) : current
    if (
      !node ||
      node.nodeName !== fresh.nodeName ||
      (node instanceof Element ? node.getAttribute('data-piece') : null) !== key
    ) {
      parent.insertBefore(fresh, current)
      continue
    }
    if (node !== current) parent.insertBefore(node, current)
    current = node.nextSibling
    if (node.isEqualNode(fresh)) continue
    if (node.nodeType === Node.TEXT_NODE) {
      node.textContent = fresh.textContent
      continue
    }
    if (!(node instanceof Element && fresh instanceof Element)) continue
    for (const name of node.getAttributeNames()) if (!fresh.hasAttribute(name)) node.removeAttribute(name)
    for (const { name, value } of fresh.attributes)
      if (node.getAttribute(name) !== value) node.setAttribute(name, value)
    patchChildren(node, fresh)
  }
  while (current) {
    const next = current.nextSibling
    current.remove()
    current = next
  }
}

export async function practice(
  page: HTMLElement,
  { request, art, esc, tip, active }: Services,
  initial: {
    saved: Game
    listen?: (receive: (snapshot: Game) => void) => void
    support?: (snapshot: Game) => void
  },
) {
  const saved = initial.saved
  if (!active()) return
  let playing = false,
    menuCard: Card | null = null,
    unbindDrag: (() => void) | undefined
  let g = saved,
    busy = false,
    selected: number | 'move' | null | undefined = null,
    energy: number | null = null,
    partner: number | null = null
  let chargeState: Game | null = null
  const phases: Record<string, string> = {
    openingDraw: '双方各抽 3 张手牌',
    intro: '对局开始',
    standby: '待机阶段',
    end: '结束阶段',
    opening: '选择起始角色',
    bonus: '后攻 · 选择一张伙伴放入能量区',
    energy: '能量阶段',
    main: '主阶段',
    attack: '攻击阶段',
    finished: '对局结束',
  }
  let inspected: Card | null | undefined = null,
    hoverKey: number | null = null,
    drawer = ''
  const types: Record<string, string> = {
    Character: '成员卡',
    Partner: '伙伴卡',
    Rebirth: 'Rebirth 卡',
  }
  const visible = new Map<number, Card>()
  const skillFor = (c: Card) => !payment && g.actions.find((a) => a.kind === 'skill' && a.source === c.key)
  const cardChoices = () => g.actions.filter((a): a is Action & { candidate: Candidate } => !!a.candidate)
  const pendingAbility = () => g.actions.find((a) => a.kind === 'answer' && a.ability)?.ability
  const batch = new Set<number>()
  let minimized = false
  const declaration = () => g.prompt === '宣言数字（1～9）'
  const standby = () => !!g.actions[0]?.standby
  const ordering = () => g.prompt === '选择先结算的能力'
  const modalChoice = () =>
    !!g.actions[0]?.loopMax ||
    standby() ||
    declaration() ||
    ordering() ||
    pendingAbility() ||
    cardChoices().length > 0
  let granted = false,
    reviewing = false
  const picking = () =>
    reviewing ? [] : cardChoices().filter((a) => !a.response || (granted && a.candidate.grantedBy))
  function selectionButtons() {
    const first = picking()[0]
    const count = first.batch ?? 1
    const valid = batch.size && (!first.exact || batch.size === count)
    const skip = g.actions.findIndex((a) => a.kind === 'answer' && !a.candidate)
    return `<button class="primary" data-pickconfirm ${valid ? '' : 'disabled'}>确认${count > 1 ? ' ' + batch.size + '/' + count : ''}</button>
      <button data-pickcancel>取消</button>
      ${!granted && skip >= 0 ? '<button data-action="' + skip + '">跳过</button>' : ''}`
  }
  function targetBar() {
    const queue = reviewing || standby() || (g.actions[0]?.response && !granted)
    const title = g.prompt || '待机效果'
    return `<div class="targetBar" role="group" aria-label="${esc(title)}">
      <span title="${esc(title)}">${esc(title)}</span>
      ${queue ? '' : selectionButtons()}
      <button data-expand>⤢ 放大${queue ? '效果列表' : ''}</button></div>`
  }
  function toggleChoice(index: number) {
    const a = g.actions[index]
    if (!picking().some((option) => option === a)) return
    if (!batch.delete(index)) {
      if (!a.batch) batch.clear()
      if (batch.size < (a.batch ?? 1)) batch.add(index)
    }
    const box = page.querySelector<HTMLElement>('.targetCards')
    const scroll = box?.scrollLeft
    const focused =
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset.pick : undefined
    if (minimized) render()
    else {
      showCandidates()
      page.querySelector<HTMLElement>('.targetCards')!.scrollLeft = scroll ?? 0
      if (focused !== undefined)
        page.querySelector<HTMLElement>(`[data-pick="${focused}"]`)?.focus({ preventScroll: true })
    }
  }
  function delta(c: Card, key: Stat) {
    const base = g.details?.[c.id]?.[key]
    return base == null || base === c[key] ? '' : c[key] > base ? ' statUp' : ' statDown'
  }
  const cardBack = (seat: number | boolean) =>
    `<span class="sleeve${seat ? ' opponentBack' : ''}" aria-label="卡背"></span>`
  function face(c: Card | undefined, attrs = '', cls = '', overlay = '') {
    if (!c?.id) return cardBack(0)
    visible.set(c.key, c)
    const target = picking().find(
      (a) => (a.candidate.field || a.candidate.zone === 'hand') && a.candidate.key === c.key,
    )
    if (target) {
      const i = g.actions.indexOf(target)
      attrs += ` data-target="${i}" aria-pressed="${batch.has(i)}"`
    }
    const side = g.players[1]
    const image = c.mask ? cardBack(side.entry === c || side.members.includes(c)) : art(c.id, c.name, false)
    return `<button class="face ${cls}${skillFor(c) ? ' skillReady' : ''}${target ? ' effectTarget' : ''}${c.type === 'Rebirth' ? ' landscape' : ''}" data-inspect="${c.key}" aria-label="${esc(c.name)}" ${attrs}>${image}${overlay}</button>`
  }
  function inspect(c?: Card | null) {
    if (!c) return '<small>点击卡片查看详情</small>'
    if (c.mask)
      return `<h2>${esc(c.name)}</h2><p>里侧 · 费用 ${c.cost} · ATK ${c.attack} / DEF ${c.defense}</p>`
    const info = g.details?.[c.effectId || c.id] || {}
    const stats =
      c.type === 'Character'
        ? `<div class="metrics">${(
            [
              ['cost', '费用'],
              ['attack', 'ATK'],
              ['defense', 'DEF'],
            ] as const
          )
            .map(([key, label]) => `<span>${label}<b class="${delta(c, key)}">${c[key]}</b></span>`)
            .join('')}</div>`
        : ''
    return `${art(c.id, c.name, false, 720)}<h2>${esc(c.name)}</h2>
      <small>${esc(c.id)} · ${esc(info.rarity)} · ${types[c.type]}</small>
      <div class="traits">${esc(info.attributes?.join(' · '))}</div>${stats}
      <p>${esc(g.details ? info.effect || c.effectText || '无效果文本' : '请重启服务端以加载卡片资料')}</p>`
  }
  const piles = {
    energy: '能量区',
    retire: '退场区',
    waiting: '休息室',
    rebirth: 'Rebirth 区',
  }
  const sourceNames: Record<string, string> = {
    ...piles,
    entry: '参赛区',
    members: '成员区',
    hand: '手牌',
    deck: '牌库',
    souls: '魂',
  }
  function sourceLabel(c: Candidate) {
    if (c.hidden) return sourceNames.energy
    if (sourceNames[c.zone ?? '']) return sourceNames[c.zone ?? '']
    // Older practice servers send only the instance key. Match copies by key, never by name.
    const same = (x: Card | null) => x != null && x.key === c.key
    for (const p of g.players) {
      if (same(p.entry)) return sourceNames.entry
      if (p.entry?.souls?.some(same)) return sourceNames.souls
      for (const zone of ['members', 'waiting', 'retire', 'energy', 'rebirth', 'hand'] as const) {
        if (Array.isArray(p[zone]) && p[zone].some(same)) return sourceNames[zone]
      }
    }
    // The deck is represented by a count even when an effect reveals its top cards.
    return sourceNames.deck
  }
  let payment: Payment | null = null
  function submit(index: number, keys?: number[]) {
    return send({ index, id: g.id, version: g.version, payment: keys })
  }
  function chooseAction(index: number, confirmed = false) {
    if (busy || !active()) return
    const a = g.actions[index]
    if (!a) return
    page.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((box) => box.close())
    closeMenu()
    if (a.kind === 'skill' && a.ability && !confirmed) return showAbility(a.ability, index)
    if (!a.cost) return submit(index)
    if (a.kind === 'pa') {
      const partners = g.players[0].energy.filter((c) => c.type === 'Partner' && !c.rest)
      if (partners.length === a.cost)
        return submit(
          index,
          partners.map((c) => c.key),
        )
      payment = { index, cost: a.cost, keys: [], slot: a.slot, pa: true }
      return render()
    }
    const ready = g.players[0].energy.filter((c) => !c.rest)
    const keys = ready
      .sort((a, b) => Number(a.type === 'Partner') - Number(b.type === 'Partner'))
      .slice(0, a.cost)
      .map((c) => c.key)
    if (ready.length === a.cost) return submit(index, keys)
    selected = a.kind === 'move' ? 'move' : a.card
    payment = {
      index,
      cost: a.cost,
      keys,
      slot: a.slot,
      skill: a.kind === 'skill' || a.kind === 'answer',
    }
    render()
  }
  function togglePay(key: number) {
    if (!payment) return
    const card = g.players[0].energy.find((c) => c.key === key && !c.rest)
    if (!card || (payment.pa && card.type !== 'Partner')) return
    show(card)
    const { keys, cost } = payment
    if (keys.includes(key)) keys.splice(keys.indexOf(key), 1)
    else {
      if (keys.length === cost) keys.shift()
      keys.push(key)
    }
    page.querySelectorAll<HTMLElement>('[data-pay]').forEach((el) => {
      const picked = keys.includes(Number(el.dataset.pay))
      el.classList.toggle('payPicked', picked)
      el.setAttribute('aria-pressed', String(picked))
    })
    const confirm = page.querySelector<HTMLButtonElement>('[data-confirm]')!
    confirm.disabled = keys.length !== cost
    confirm.textContent = `${payment.pa ? '攻击' : '支付'} ${keys.length} / ${cost}`
  }
  function quickActions() {
    if (modalChoice()) return ''
    const skills = g.actions.filter((a) => a.label && a.kind !== 'skill' && !a.candidate)
    if (!payment && skills.length)
      return `<div class="quickActions vaChoices" role="group" aria-label="卡片效果">
      ${g.prompt ? `<strong>${esc(g.prompt)}</strong>` : ''}
      ${skills.map((a) => `<button class="primary" data-action="${g.actions.indexOf(a)}">${esc(a.label)}${a.cost ? ' · ' + a.cost + ' 能量' : ''}</button>`).join('')}
    </div>`
    if (playing || g.result) return ''
    if (payment) {
      const { cost, keys, slot = -1, pa, skill } = payment
      const title = pa ? '选择竖置伙伴' : skill ? '选择效果费用' : `支付${slot < 0 ? '前排' : '后排 ' + (slot + 1)}费用`
      return `<div class="quickActions paymentPrompt" role="group" aria-label="${title}">
        <strong>${title}</strong>
        <div class="promptActions"><button class="primary" data-confirm ${keys.length === cost ? '' : 'disabled'}>${pa ? '攻击' : '支付'} ${keys.length} / ${cost}</button><button data-cancel>取消</button></div></div>`
    }
    if (g.phase === 'bonus' && g.actor === 0) {
      const index = g.actions.findIndex((a) => a.kind === 'bonus' && a.card === partner)
      return `<div class="quickActions bonusPrompt">
        <span role="status">${index < 0 ? '你是后攻，请从手牌选择 1 张伙伴卡放入能量区' : '已选择 1 张伙伴卡，请确认放入能量区'}</span>
        ${index < 0 ? '' : `<button class="primary" data-action="${index}">确认放置</button>`}
      </div>`
    }
    if (energy === null && partner === null) return ''
    const index = g.actions.findIndex(
      (a) => a.kind === 'charge' && a.partner === partner && a.card === energy,
    )
    return `<div class="quickActions"><button class="primary" data-action="${index}">填充</button></div>`
  }
  function phaseButton() {
    if (playing || g.result || payment || partner !== null || energy !== null) return ''
    const a = g.actions.find((a) =>
      a.kind === 'charge' ? a.card === energy && a.partner === partner : ['battle', 'end'].includes(a.kind),
    )
    if (!a) return ''
    const label =
      a.kind === 'charge' ? '跳过填充' : a.kind === 'battle' && g.turn > 1 ? '攻击阶段' : '结束回合'
    return `<button class="primary advance" data-action="${g.actions.indexOf(a)}">${label} ›</button>`
  }
  function turnDivider() {
    // A response prompt can temporarily give control to the other player.
    const owner = g.first == null ? g.actor : (g.first + g.turn - 1) % 2
    const phase = g.result ? '对局结束' : g.phase === 'bonus' ? '伙伴充能' : phases[g.phase]
    return `<div class="turnDivider${g.turn && owner ? ' opponentTurn' : ''}" role="status">
      <div class="turnText">
        <span>${g.turn ? '第 ' + g.turn + ' 回合' : '对局准备'}</span>
        ${g.turn && !g.result ? `<span class="turnOwner">${owner ? '对手' : '我方'}回合</span>` : ''}
        <span>${phase}</span>
      </div>
    </div>`
  }
  function turnPanel(seat: number) {
    const p = g.players[seat]
    const level = p.members.filter(Boolean).length + p.retire.length
    return `<div class="seatLabel">
      <span class="talent">本领发挥 Lv.${level}</span>
      ${!seat && g.actor === seat ? phaseButton() : ''}
    </div>`
  }
  function field(p: Player) {
    const sleeve = cardBack(p.seat)
    function zone(name: string, caption: string, body = '', pileKey = '', slot: number | null = null) {
      if (
        !p.seat &&
        !payment &&
        ['rebirth', 'waiting'].includes(pileKey) &&
        g.actions.some((a) => a.kind === 'skill' && a.zone === pileKey)
      )
        name += ' skillReady'
      const pileAttr = pileKey ? `data-zone="${p.seat}:${pileKey}"` : ''
      const target =
        !payment && !p.seat && slot !== null
          ? g.actions.find(
              (a) =>
                a.slot === slot &&
                (selected === 'move' ? a.kind === 'move' : a.kind === 'play' && a.card === selected),
            )
          : null
      const support =
        !payment &&
        !p.seat &&
        slot !== null &&
        slot >= 0 &&
        g.actions.some((a) => a.kind === 'attack' && a.slot === slot)
      const slotAttr = ['rebirth', 'waiting', 'energy', 'retire'].includes(pileKey)
        ? 'role="button" tabindex="0"'
        : slot === null
          ? ''
          : `data-slot="${slot}"`
      const destination =
        !p.seat && payment && slot === payment.slot ? (payment.pa ? ' pendingSupport' : ' pendingSlot') : ''
      const mark = target ? `data-target="${g.actions.indexOf(target)}" tabindex="0" role="button"` : ''
      const frame =
        slot !== null || name === 'stock' || name === 'discard'
          ? '<span class="slotFrame" aria-hidden="true"></span>'
          : ''
      return `<div class="matZone ${name}${destination}${support ? ' canSupport' : ''}" ${pileAttr} ${slotAttr} ${mark}>
        ${frame}<span class="matCaption">${caption}</span>${body}</div>`
    }
    const stack = (key: 'waiting' | 'retire' | 'rebirth', label: string) => {
      const cards = p[key]
      let body
      if (key === 'rebirth') {
        for (const c of cards) visible.set(c.key, c)
        // The whole row opens the pile. Faces have no independent focus or menu.
        body =
          '<div class="reRow">' +
          cards
            .map(
              (c) =>
                `<span class="face" data-inspect="${c.key}" aria-hidden="true">${art(c.id, c.name, false)}</span>`,
            )
            .join('') +
          '</div>'
      } else if (key === 'retire') {
        body = Array.from(
          { length: 7 },
          (_, i) =>
            `<div class="loss"><span class="lossLine"><b>${i + 1}</b></span>${cards[i] ? face(cards[i]) : ''}</div>`,
        ).join('')
      } else {
        const top = cards.at(-1)
        body = top ? face(top, '', top.type === 'Rebirth' ? 'verticalRe' : '') : ''
      }
      return zone(
        key === 'waiting' ? 'discard' : key,
        label + ' ' + cards.length + (key === 'retire' ? '/7' : ''),
        body,
        key,
      )
    }
    let hidden = 0
    const lane = (cards: Card[]) =>
      '<div class="energyLane">' +
      cards
        .map((c, slot) => {
          const choice =
            !payment &&
            picking().find(
              ({ candidate: option }) =>
                option.zone === 'energy' &&
                (option.hidden
                  ? c.type !== 'Partner' && option.energySide === p.seat && option.energySlot === slot
                  : c.key != null && option.key === c.key),
            )
          const index = choice ? g.actions.indexOf(choice) : -1
          const choiceAttr =
            index < 0
              ? ''
              : `data-energy-target="${index}" tabindex="0" role="button" aria-pressed="${batch.has(index)}"`
          if (c.covered && c.id && !p.seat) visible.set(c.key, c)
          const piece = c.key ?? 'hidden-' + hidden++
          const tile = c.covered
            ? sleeve.replace('class=', `data-cover="${c.key}" class=`)
            : c.id
              ? face(c)
              : sleeve
          const preview =
            !p.seat && c.covered && c.id
              ? `<span class="energyFront${c.type === 'Rebirth' ? ' wideArt' : ''}" aria-hidden="true">${art(c.id, '', false)}</span>`
              : ''
          const canPay = payment && !p.seat && !c.rest && (!payment.pa || c.type === 'Partner')
          const payAttr =
            canPay && payment
              ? `data-pay="${c.key}" tabindex="0" role="button" aria-label="${esc(c.name)}" aria-pressed="${payment.keys.includes(c.key)}"`
              : ''
          const highlight = canPay && payment?.keys.includes(c.key) ? ' payPicked' : ''
          return `<div data-piece="${piece}" ${choiceAttr} ${payAttr} class="spread ${highlight}${c.rest ? 'rested' : ''}">${tile}${preview}</div>`
        })
        .join('') +
      '</div>'
    const energyCards =
      lane(p.energy.filter((c) => c.type === 'Partner')) + lane(p.energy.filter((c) => c.type !== 'Partner'))
    const ready = p.energy.filter((c) => !c.rest)
    const stats =
      p.entry?.type === 'Character'
        ? `<span class="battleStats">
      <b class="cost${delta(p.entry, 'cost')}" aria-label="费用">${p.entry.cost}</b>
      <b class="atk${delta(p.entry, 'attack')}" aria-label="攻击力">${p.entry.partnerAttack ? 'P' : p.entry.attack}</b>
      <b class="def${p.damage ? ' wounded' : ''}${delta(p.entry, 'defense')}" aria-label="剩余防御力">${Math.max(0, p.entry.defense - p.damage)}</b></span>`
        : ''
    const entryState = !p.seat && selected === 'move' ? 'picked' : ''
    const covered = ['bonus', 'openingDraw'].includes(g.phase)
    const entry =
      covered || (!p.entry && g.phase === 'intro')
        ? sleeve
        : p.entry
          ? face(p.entry, '', entryState, stats)
          : ''
    return `<section class="mat ${p.seat ? 'away' : 'mine'}"><div class="playArea">
      ${stack('rebirth', 'Reバース置場')}
      ${zone('entry', entry ? '' : 'エントリー', entry, '', -1)}
      ${zone('stock', '牌库 ' + p.deck, sleeve)}
      ${stack('retire', 'リタイア置場')}
      ${p.members.map((c, i) => zone('member' + (c?.rest ? ' rested' : ''), c ? esc(c.name) : 'メンバー', c ? face(c) : '', '', i)).join('')}
      ${stack('waiting', '休息室')}
      ${zone('power', `エネルギー置場 · ${ready.length}/${p.energy.length} · 竖置伙伴 ${ready.filter((c) => c.type === 'Partner').length}`, energyCards, 'energy')}
      ${turnPanel(p.seat)}</div></section>`
  }
  function show(c?: Card) {
    if (!c || inspected === c) return
    inspected = c
    page.querySelector<HTMLElement>('.reader .reading')!.innerHTML = inspect(c)
  }
  function toggleDrawer(which: string) {
    drawer = drawer === which ? '' : which
    page.querySelector<HTMLElement>('.duel')!.dataset.drawer = drawer
  }
  function showPile(value: string) {
    const [seat, key] = value.split(':') as [string, keyof typeof piles]
    const box = page.querySelector<HTMLDialogElement>('.pileBox')!
    box.setAttribute('aria-label', '查看区域')
    box.oncancel = null
    const cards: Card[] = g.players[Number(seat)][key]
    box.innerHTML = `<button class="dialogClose" data-closepile aria-label="关闭">×</button><h2>${seat === '0' ? '我方' : '对手'} · ${piles[key]} (${cards.length})</h2>
      <div class="options">${
        cards
          .map((c) => {
            const skill = !minimized && skillFor(c)
            return `<div>${c.id ? face(c) : cardBack(Number(seat))}<small>${!c.id ? '盖放' : c.covered ? '己方盖放' : esc(c.name)}${c.rest ? ' · 横置' : ''}</small>
          ${skill ? `<button class="primary" data-action="${g.actions.indexOf(skill)}">发动效果${skill.cost ? ' · ' + skill.cost + ' 能量' : ''}</button>` : ''}</div>`
          })
          .join('') || '<p class="emptyPile">暂无卡片</p>'
      }</div>`
    box.showModal()
  }
  function listArt(id: string, name: string) {
    const image = art(id, name, false)
    return [...visible.values()].some((c) => c.id === id && c.type === 'Rebirth')
      ? `<span class="portraitArt">${image}</span>`
      : image
  }
  function showAbility(info: NonNullable<Action['ability']>, index?: number) {
    const box = page.querySelector<HTMLDialogElement>('.pileBox')!
    const manual = index !== undefined
    const buttons = manual
      ? `<button class="primary" data-activate="${index}">发动</button>${info.optional ? '<button data-closepile>不发动</button>' : ''}`
      : g.actions
          .map((a, i) => `<button class="${i ? '' : 'primary'}" data-action="${i}">${esc(a.label)}</button>`)
          .join('')
    box.setAttribute('aria-label', '发动效果 · ' + info.name)
    box.innerHTML = `<div class="effectHeader"><h2>${esc(manual ? info.name : g.prompt || info.name)}</h2>
      <small>发动效果 · ${esc(info.id)}</small></div>
      <div class="abilityBody">${listArt(info.id, info.name)}<p>${esc(info.text || g.details?.[info.id]?.effect)}</p></div>
      <div class="abilityButtons">${buttons}</div>`
    box.oncancel = manual ? null : (e) => e.preventDefault()
    box.showModal()
  }
  function showCandidates() {
    if (standby()) {
      const dialog = page.querySelector<HTMLDialogElement>('.pileBox')!
      dialog.setAttribute('aria-label', '待机效果')
      dialog.oncancel = (e) => e.preventDefault()
      dialog.innerHTML =
        '<div class="effectHeader"><h2>待机效果</h2><button data-minimize>− 缩小</button></div>' +
        '<div class="standbyList">' +
        g.actions
          .map(({ standby: row }, index) => {
            if (!row) return ''
            return `<article class="standbyRow">
            <div class="standbyArt">${listArt(row.id, row.name)}<span>${esc(row.location)}</span></div>
            <div><strong>${esc(row.name)}</strong><p>${esc(row.text)}</p></div>
            <div class="standbyButtons"><button class="primary" data-action="${index}">发动</button>
              ${row.skip === undefined ? '' : '<button data-action="' + row.skip + '">跳过</button>'}
            </div></article>`
          })
          .join('') +
        '</div>'
      dialog.showModal()
      return
    }
    const max = g.actions[0]?.loopMax
    if (max) {
      const box = page.querySelector<HTMLDialogElement>('.pileBox')!
      const proposing = g.prompt === '声明复制循环次数'
      box.setAttribute('aria-label', g.prompt!)
      box.oncancel = (e) => e.preventDefault()
      box.innerHTML =
        '<div class="effectHeader"><h2>' +
        esc(g.prompt!) +
        '</h2></div>' +
        '<form class="abilityButtons"><input aria-label="循环次数" type="number" inputmode="numeric" step="1" min="' +
        (proposing ? 1 : 0) +
        '" max="' +
        max +
        '" value="' +
        (proposing ? 1 : max) +
        '" required autofocus><button type="submit" class="primary">' +
        (proposing ? '确认次数' : '同意或按输入次数中断') +
        '</button></form>'
      box.querySelector('form')!.onsubmit = (e) => {
        e.preventDefault()
        const loopCount = box.querySelector('input')!.valueAsNumber
        if (!busy && active() && Number.isSafeInteger(loopCount)) {
          box.close()
          void send({ id: g.id, version: g.version, index: 0, loopCount })
        }
      }
      box.showModal()
      return
    }
    if (declaration() || ordering()) {
      const dialog = page.querySelector<HTMLDialogElement>('.pileBox')!
      dialog.setAttribute('aria-label', g.prompt!)
      dialog.oncancel = (e) => e.preventDefault()
      dialog.innerHTML =
        '<div class="effectHeader"><h2>' +
        esc(g.prompt!) +
        '</h2></div>' +
        (declaration()
          ? '<form class="abilityButtons"><input aria-label="宣言数字" type="text" inputmode="numeric" pattern="[1-9]" maxlength="1" required placeholder="1～9" autofocus><button type="submit" class="primary">确认宣言</button></form>'
          : '<div class="abilityButtons pendingOrder">' +
            g.actions
              .map((a, i) => '<button data-action="' + i + '">' + esc(a.label) + '</button>')
              .join('') +
            '</div>')
      const form = dialog.querySelector('form')
      if (form)
        form.onsubmit = (event) => {
          event.preventDefault()
          const value = form.querySelector('input')!.value
          const index = g.actions.findIndex((a) => a.kind === 'answer' && a.label === value)
          if (/^[1-9]$/.test(value) && index >= 0) chooseAction(index)
        }
      dialog.showModal()
      return
    }
    const info = pendingAbility()
    if (info) return showAbility(info)
    const box = page.querySelector<HTMLDialogElement>('.pileBox')!
    const options = cardChoices()
    const response = options[0].response
    const grant = options.find((a) => a.candidate.grantedBy)?.candidate.grantedBy
    box.oncancel = (e) => {
      e.preventDefault()
      collapseTargets()
    }
    box.setAttribute('aria-label', g.prompt ?? '选择效果对象')
    if (reviewing) {
      const row = options[0].origin
      const pass = g.actions.findIndex((a) => a.kind === 'answer' && !a.candidate)
      box.innerHTML = `<div class="effectHeader"><h2>待机效果</h2><button data-minimize>− 缩小</button></div>
        <div class="standbyList"><article class="standbyRow">
          <div class="standbyArt">${row ? listArt(row.id, row.name) : ''}</div>
          <div><strong>${esc(row?.name ?? '选择效果对象')}</strong><p>${esc(row?.text ?? g.prompt)}</p></div>
          <div class="standbyButtons"><button class="primary" data-resume>继续选择</button>
          ${pass >= 0 ? '<button data-action="' + pass + '">跳过</button>' : ''}</div>
        </article></div>`
      box.showModal()
      return
    }
    if (response && !granted) {
      const entries = options.flatMap((a) => {
        const c = a.candidate
        if (c.native === false) return []
        return [
          {
            id: c.id!,
            name: c.name!,
            location: '手牌',
            text: c.responseText ?? g.details?.[c.id!]?.effect ?? response,
            button: 'data-action="' + g.actions.indexOf(a) + '"',
          },
        ]
      })
      if (grant) entries.push({ ...grant, button: 'data-grant' })
      const pass = g.actions.findIndex((a) => !a.candidate)
      box.innerHTML = `<div class="effectHeader"><h2>${esc(g.prompt)}</h2><button data-minimize>− 缩小</button></div>
        <div class="standbyList">${entries
          .map(
            (row) => `<article class="standbyRow">
        <div class="standbyArt">${listArt(row.id, row.name)}<span>${esc(row.location)}</span></div>
        <div><strong>${esc(row.name)}</strong><p>${esc(row.text)}</p></div>
        <div class="standbyButtons"><button class="primary" ${row.button}>发动</button></div></article>`,
          )
          .join('')}</div>
        ${pass >= 0 ? '<button data-action="' + pass + '">不' + response + '</button>' : ''}`
      box.showModal()
      return
    }
    const origin = granted ? grant : options[0].origin
    const title = granted ? '选择用于' + response + '的手牌' : g.prompt || '选择效果对象'
    const titlePrefix = origin ? origin.name + ' · ' : ''
    const heading = titlePrefix && title.startsWith(titlePrefix) ? title.slice(titlePrefix.length) : title
    box.innerHTML = `<div class="effectHeader"><h2>${esc(heading)}</h2><button data-minimize>− 缩小</button></div>
      ${
        origin
          ? `<div class="choiceSource">
      ${listArt(origin.id, origin.name)}<div><strong>${esc(origin.name)}</strong>
      <p>${esc(origin.text)}</p></div></div>`
          : ''
      }
      <div class="options targetCards">${picking()
        .map((a) => {
          const c = a.candidate,
            i = g.actions.indexOf(a)
          const order = [...batch].indexOf(i)
          let location = sourceLabel(c)
          if (c.hidden && c.energySlot != null)
            location = (c.energySide ? '对方' : '我方') + '能量 ' + (c.energySlot + 1) + '号'
          if (c.key != null)
            for (const p of g.players) {
              const zone = c.zone as keyof Player
              const list = p[zone]
              const pos = Array.isArray(list)
                ? (list as (Card | null)[]).findIndex((x) => x?.key === c.key)
                : -1
              if (pos >= 0 && c.zone === 'energy') {
                const partner = c.type === 'Partner'
                const slot = p.energy
                  .filter((x) => (x.type === 'Partner') === partner)
                  .findIndex((x) => x.key === c.key)
                location = (p.seat ? '对方' : '我方') + (partner ? '伙伴' : '能量') + ' ' + (slot + 1) + '号'
                break
              }
              if (pos >= 0 || p.entry?.key === c.key) {
                location = (p.seat ? '对方' : '我方') + location + (pos >= 0 ? ' ' + (pos + 1) + '号' : '')
                break
              }
            }
          const state = [
            c.hidden || c.mask ? '盖放' : '',
            c.field || c.zone === 'energy' ? (c.rest ? '横置' : '竖置') : '',
          ]
            .filter(Boolean)
            .join(' · ')
          return `<div><button class="face${c.type === 'Rebirth' ? ' landscape' : ''}" data-pick="${i}" aria-pressed="${order >= 0}" ${a.batch && order >= 0 ? 'data-order="' + (order + 1) + '"' : ''} aria-label="${esc(location + ' ' + state)}">
        ${c.hidden || c.mask ? cardBack(c.hidden ? (c.energySide ?? 1) : 0) : art(c.id!, c.name, false)}</button>
        <small class="pickLocation">${esc(location)}${state ? '<br><b>' + state + '</b>' : ''}</small></div>`
        })
        .join('')}</div>
      <div class="abilityButtons">${selectionButtons()}</div>`
    box.showModal()
  }
  function collapseTargets() {
    page.querySelector<HTMLDialogElement>('.pileBox')!.close()
    minimized = true
    render()
  }
  function closeMenu() {
    page.querySelector<HTMLElement>('.menuLift')?.classList.remove('menuLift')
    page.querySelector<HTMLElement>('.cardMenu')?.remove()
    page.querySelector<HTMLElement>('.supporting')?.classList.remove('supporting')
  }
  function supportMenu() {
    closeMenu()
    const front = page.querySelector<HTMLElement>('.mine .entry .face')!
    showMenu(front, [
      ...g.actions.flatMap((a, i) =>
        a.kind === 'attack' || a.kind === 'pa'
          ? [
              '<button data-action="' +
                i +
                '">后排 ' +
                (a.slot! + 1) +
                (a.kind === 'pa' ? ' · 伙伴攻击' : ' · 支援') +
                '</button>',
            ]
          : [],
      ),
      '<button data-abort>取消</button>',
    ])
  }
  function onDrop(index: number, card: HTMLElement, zone: Element) {
    if (busy || !active()) return
    if (index === -1) return supportMenu()
    const action = g.actions[index]
    if (action.kind !== 'attack') return chooseAction(index)
    const partnerIndex = g.actions.findIndex((a) => a.kind === 'pa' && a.slot === action.slot)
    if (partnerIndex < 0) return chooseAction(index)
    card.classList.add('supporting')
    showMenu(zone, [
      `<button data-action="${index}">普通攻击</button>`,
      `<button data-action="${partnerIndex}">伙伴攻击</button>`,
    ])
  }
  function menu(el: HTMLElement, c: Card) {
    closeMenu()
    show(c)
    menuCard = c
    const p = g.players[0],
      slot = p.members.indexOf(c)
    const hand = (p.hand as Card[]).includes(c),
      entry = p.entry === c
    el.classList.add('menuLift')
    const options = ['<button data-view>查看</button>']
    const action = (a: Action, label: string) =>
      `<button data-action="${g.actions.indexOf(a)}">${label}</button>`
    if (el.closest('.picker'))
      options.push(
        action(
          g.actions.find((a) => a.card === c.key)!,
          '选择起始角色',
        ),
      )
    const zone = el.closest<HTMLElement>('[data-zone]')
    if (zone) options.push(`<button data-list="${zone.dataset.zone}">区域列表</button>`)
    if (!g.result && (hand || entry || slot >= 0)) {
      if (hand) {
        const move = g.actions.find((a) => a.card === c.key || a.partner === c.key)
        if (move?.kind === 'bonus' || move?.kind === 'set')
          options.push(action(move, move.kind === 'set' ? '放置 · 设置' : '放置 · 充能'))
        else
          options.push(
            `<button data-place ${move ? '' : 'disabled'}>${[energy, partner].includes(c.key) ? '取消放置' : '放置'}</button>`,
          )
      }
      if (entry && g.actions.some((a) => a.kind === 'attack'))
        options.push('<button data-attack>攻击</button>')
      if (entry && g.phase === 'main' && p.members.includes(null))
        options.push(
          `<button data-move ${g.actions.some((a) => a.kind === 'move') ? '' : 'disabled'}>进场 · ${c.cost} 费</button>`,
        )
      for (const a of g.actions.filter(
        (a) => slot >= 0 && a.slot === slot && ['attack', 'pa'].includes(a.kind),
      )) {
        el.classList.add('supporting')
        options.push(action(a, a.kind === 'pa' ? '支援 · 伙伴攻击' : '支援 · 普通攻击'))
      }
      const skill = g.actions.find((a) => a.kind === 'skill' && a.source === c.key)
      if (skill) options.push(action(skill, '发动效果'))
    }
    showMenu(el, options)
  }
  function showMenu(el: Element, options: string[]) {
    const pop = document.createElement('div')
    pop.className = 'cardMenu'
    pop.innerHTML = options.join('')
    const host = el.closest('dialog') || page.querySelector<HTMLElement>('.duel')!
    host.append(pop)
    const r = el.getBoundingClientRect(),
      w = pop.offsetWidth,
      h = pop.offsetHeight
    pop.style.left = Math.max(5, Math.min(innerWidth - w - 5, r.x + (r.width - w) / 2)) + 'px'
    pop.style.top =
      Math.max(5, Math.min(innerHeight - h - 5, r.top > h + 8 ? r.top - h - 5 : r.bottom + 5)) + 'px'
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      pop.animate(
        [
          { opacity: 0, translate: '0 -6px' },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: 250, easing: 'cubic-bezier(.33,1,.68,1)' },
      )
  }
  function render() {
    const p = g.players[0],
      actions = g.actions
    if (!playing && ['energy', 'bonus'].includes(g.phase) && g.actor === 0 && chargeState !== g) {
      chargeState = g
      partner =
        (p.hand as Card[]).find(
          (c) =>
            c.type === 'Partner' &&
            actions.some((a) =>
              g.phase === 'bonus'
                ? a.kind === 'bonus' && a.card === c.key
                : a.kind === 'charge' && a.partner === c.key && a.card === null,
            ),
        )?.key ?? null
    }
    const opening = g.phase === 'opening' && g.actor === 0 && !playing
    const phaseLabel = g.phase === 'bonus' && g.actor === 1 ? '对手后攻 · 选择伙伴充能' : phases[g.phase]
    visible.clear()
    const starters = opening ? openingChoices(g) : []
    const tiles = (p.hand as Card[])
      .map((c) => {
        const enabled = !payment && actions.some((a) => a.card === c.key || a.partner === c.key)
        const picked = [selected, energy, partner].includes(c.key)
        return `<div class="spread" data-piece="${c.key}">${face(c, enabled ? `data-card="${c.key}"` : '', picked ? 'picked' : '')}
        <span>${c.type === 'Character' ? c.cost + '费' : types[c.type]}</span></div>`
      })
      .join('')
    let controls = ''
    if (!playing) {
      if (opening) controls = '选择后随机决定先后攻'
      if (g.phase === 'energy')
        controls = `伙伴 ${+(partner !== null)}/1 · 非伙伴 ${+(energy !== null)}/1`
      if (g.phase === 'main')
        controls = selected !== null ? '点选高亮卡位放置' : '点击或拖动卡片放置'
      if (g.phase === 'attack')
        controls = actions.length > 1 ? '点击高亮成员或拖至前排攻击' : '暂无可支援成员'
      if (payment) controls = '点选可更换 · 金色为已选'
      if (g.actor === 1) controls = '等待对手操作…'
      if (g.result) controls = '对局结束'
    }
    const opponent = g.players[1]
    inspected ??= starters[0]?.card || p.entry || (p.hand as Card[])[0]
    const picker = opening
      ? `<dialog class="picker" aria-label="选择起始角色">
      <button class="dialogClose" data-go="competition" aria-label="关闭">×</button>
      <h2>选择起始角色</h2><small>选择一张费用 ≤ 2 的角色放入 Entry</small>
      <div class="options">${starters.map(({ card: c, index: i }) => `<div>${face(c, `data-action="${i}"`)}<b>${c.cost} 费 · ${c.attack} / ${c.defense}</b></div>`).join('')}</div></dialog>`
      : ''
    const scrollLeft = page.querySelector<HTMLElement>('.own')?.scrollLeft || 0
    const template = document.createElement('template')
    template.innerHTML = `<div class="duel" aria-busy="${playing}" data-drawer="${drawer}">
      <div class="turnBar"><strong>${g.turn ? '第 ' + g.turn + ' 回合 · ' : ''}${phaseLabel}</strong>
        ${initial.support ? '<span class="matchClock" hidden></span><button data-board-support aria-label="对局反馈或举报">反馈</button>' : ''}
        <button data-drawer="info">卡片详情</button><button data-drawer="log">对局记录</button>
        ${!g.result ? '<button data-concede>认输</button>' : ''}<button data-go="competition">返回比赛</button></div>
      <aside class="reader"><div class="panelTitle">卡片详情<button data-drawer="info">收起</button></div>
        <div class="reading">${inspect(inspected)}</div><small>房间对战 · ${g.va ? '卡片效果已启用' : '本局全部卡效关闭（基础模式）'}</small></aside>
      <div class="tabletop">
        <div class="matBackdrop" aria-hidden="true"></div>
        <div class="grip rival"><small>对手手牌 ${opponent.hand}</small>${Array.from({ length: opponent.hand as number }, () => `<div class="spread">${cardBack(1)}</div>`).join('')}</div>
        ${field(opponent)}${turnDivider()}${field(p)}
        <div class="controls">${minimized ? targetBar() : controls ? `<span class="boardHint" role="status">${controls}</span>` : ''}</div>
        <div class="grip own"><small>我方手牌 ${(p.hand as Card[]).length}</small>${tiles}</div>
        ${quickActions()}${picker}<dialog class="cardInfo" aria-label="卡片详情"></dialog><dialog class="pileBox" aria-label="查看区域"></dialog>
        <dialog class="matchConfirm" aria-label="确认认输">
          <h2>确认认输？</h2><p>认输将立即结束本局。</p>
          <form method="dialog" class="abilityButtons"><button autofocus>取消</button><button type="button" class="primary" data-concede-confirm>确认认输</button></form>
        </dialog>
      </div>
      <aside class="chronicle">${g.kind === 'activate' ? `<section class="effectReading"><div class="panelTitle">发动效果</div><div class="reading">${inspect(g.target as Card)}</div></section>` : ''}<div class="panelTitle">对局记录<button data-drawer="log">收起</button></div>
        ${
          g.events
            .slice()
            .reverse()
            .map((e) => `<p><b>${e.turn} · ${e.seat ? '对手' : '我方'}</b> ${esc(e.text)}</p>`)
            .join('') || '<small>等待选择起始角色</small>'
        }</aside>
    </div>`
    unbindDrag?.()
    unbindDrag = undefined
    patchChildren(page, template.content)
    if (hoverKey !== null && busy) show(visible.get(hoverKey!))
    if (g.kind === 'activate') page.querySelector<HTMLElement>('.chronicle')!.scrollTop = 0
    if (!playing && g.result) {
      page.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((d) => d.close())
      page.dispatchEvent(new Event('match-finished'))
    } else if (!playing && !minimized && modalChoice()) showCandidates()
    // Set layout variables through CSSOM, including after a keyed DOM patch.
    for (const row of page.querySelectorAll<HTMLElement>('.reRow,.energyLane')) {
      row.style.setProperty('--gaps', String(Math.max(1, row.children.length - 1)))
      ;(Array.from(row.children) as HTMLElement[]).forEach((el, i) =>
        el.style.setProperty('--index', String(i)),
      )
    }
    page.querySelector<HTMLElement>('.own')!.scrollLeft = scrollLeft
    if (opening) {
      const box = page.querySelector<HTMLDialogElement>('.picker')!
      box.oncancel = (e) => {
        e.preventDefault()
        box.querySelector<HTMLButtonElement>('.dialogClose')!.click()
      }
      box.showModal()
    }
    if (!playing && !payment && !g.prompt && ['main', 'attack'].includes(g.phase))
      unbindDrag = bindDrag(page.querySelector<HTMLElement>('.tabletop')!, g, closeMenu, onDrop)
  }
  const inbox: Game[] = []
  function receive(snapshot: Game) {
    if (!active() || snapshot.version <= g.version) return
    if (busy) inbox.push(snapshot)
    else send(undefined, snapshot)
  }
  async function send(data?: RoomAction, remote?: Game) {
    busy = true
    page.querySelector<HTMLElement>('.duel')?.setAttribute('aria-busy', 'true')
    let final
    try {
      const { frames = [], ...snapshot } = remote ?? (await request(data!))!
      final = snapshot
      minimized = false
      batch.clear()
      granted = reviewing = false
      if (!active()) return
      payment = selected = energy = partner = inspected = menuCard = null
      drawer = ''
      if (frames.length) {
        playing = true
        closeMenu()
        page.querySelectorAll<HTMLDialogElement>('.tabletop dialog').forEach((d) => d.close())
        await playFrames(
          page,
          g,
          frames,
          phases,
          (frame) => {
            g = {
              ...snapshot,
              ...frame,
              va: snapshot.va,
              actions: [],
              starters: [],
              details: snapshot.details,
            }
            if (frame.kind === 'activate') inspected = frame.target
            render()
          },
          active,
          art,
        )
      }
    } catch (err) {
      if (active()) tip(err instanceof Error ? err.message : String(err))
      if (final) console.error(err)
    } finally {
      playing = busy = false
      if (active()) page.querySelector<HTMLElement>('.duel')?.setAttribute('aria-busy', 'false')
      if (final && active()) {
        g = final
        render()
      } else if (g && active() && modalChoice()) render()
      while (inbox.length && !busy) receive(inbox.shift()!)
    }
  }
  page.onpointerover = (e) => {
    if (!active() || e.buttons || e.pointerType !== 'mouse') return
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-inspect],[data-cover]')
    hoverKey = target ? Number(target.dataset.inspect ?? target.dataset.cover) : null
    if (target) show(visible.get(hoverKey!))
  }
  page.onkeydown = (e) => {
    if (!active() || busy) return
    if (e.key === 'Escape') {
      if (page.querySelector<HTMLElement>('.cardMenu')!) {
        e.preventDefault()
        return closeMenu()
      }
      if (page.querySelector<HTMLElement>('dialog[open]')!) return
      payment = selected = null
      drawer = ''
      if (page.querySelector<HTMLElement>('.duel')!) render()
    }
    if (
      ['Enter', ' '].includes(e.key) &&
      (e.target as HTMLElement).matches('[data-target],[data-pay],[data-energy-target],.matZone[data-zone]')
    ) {
      e.preventDefault()
      ;(e.target as HTMLElement).click()
    }
  }
  page.onclick = (e) => {
    if (!active() || busy) return
    const b = (e.target as HTMLElement).closest('button')
    if (b?.disabled) return
    const d = b?.dataset || {}
    if ('boardSupport' in d) return initial.support?.(g)
    if ('resume' in d) {
      reviewing = false
      return showCandidates()
    }
    if ('grant' in d) {
      granted = true
      return showCandidates()
    }
    if ('pick' in d) return toggleChoice(Number(d.pick))
    if ('pickconfirm' in d) {
      const selection = [...batch]
      const index = selection[0]
      if (index === undefined) return
      if (!g.actions[index].batch) return chooseAction(index)
      return send({ id: g.id, version: g.version, index, selection })
    }
    if ('pickcancel' in d) {
      batch.clear()
      minimized = false
      if (granted) {
        granted = false
        return render()
      }
      const back = g.actions.findIndex((a) => a.kind === 'back')
      if (back >= 0) return chooseAction(back)
      reviewing = true
      return render()
    }
    if ('attack' in d) return supportMenu()
    if ('abort' in d) return closeMenu()
    if ('minimize' in d) return collapseTargets()
    if ('expand' in d) {
      minimized = false
      return render()
    }
    if ('closepile' in d) return page.querySelector<HTMLDialogElement>('.pileBox')!.close()
    const hit = e.target as HTMLElement
    const energyTarget = hit.closest<HTMLElement>('[data-energy-target]')
    if (minimized && energyTarget) return toggleChoice(Number(energyTarget.dataset.energyTarget))
    const area = hit.closest<HTMLElement>('.matZone[data-zone]')
    if (area && !(payment && hit.closest('[data-pay]'))) {
      closeMenu()
      return showPile(area.dataset.zone!)
    }
    if (minimized && 'target' in d) return toggleChoice(Number(d.target))
    if (minimized && 'inspect' in d) return show(visible.get(Number(d.inspect)))
    if ('activate' in d && !payment) return chooseAction(Number(d.activate), true)
    if ('action' in d && !payment) return chooseAction(Number(d.action))
    if (payment) {
      if ('confirm' in d) return submit(payment.index, payment.keys)
      if ('cancel' in d) {
        payment = selected = null
        return render()
      }
      const pay = (e.target as HTMLElement).closest<HTMLElement>('[data-pay]')
      if (pay) return togglePay(Number(pay.dataset.pay))
      if (!('drawer' in d)) return
    }
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-target]')
    if (target) return chooseAction(Number(target.dataset.target))
    if (!(e.target as HTMLElement).closest('.cardMenu')) closeMenu()
    if ('drawer' in d) return toggleDrawer(d.drawer!)
    if ('view' in d) {
      closeMenu()
      const dialog = page.querySelector<HTMLDialogElement>('.cardInfo')!
      dialog.innerHTML = `<form method="dialog"><button class="dialogClose" aria-label="关闭">×</button></form><h2>卡片详情</h2><div class="reading">${inspect(menuCard)}</div>`
      return dialog.showModal()
    }
    if ('list' in d) {
      closeMenu()
      return showPile(d.list!)
    }
    if ('move' in d || 'place' in d) {
      selected = 'move' in d ? 'move' : menuCard!.key
      render()
      // Removing the menu otherwise leaves Escape outside the table's key handler.
      page.querySelector<HTMLElement>('.face.picked')?.focus({ preventScroll: true })
      return
    }
    if (g.actor === 0 && 'card' in d && ['energy', 'bonus'].includes(g.phase)) {
      const key = Number(d.card),
        c = visible.get(key)
      if (!c) return
      inspected = c
      if (c.type === 'Partner') partner = partner === key ? null : key
      else energy = energy === key ? null : key
      return render()
    }
    if ('inspect' in d) return menu(b!, visible.get(Number(d.inspect))!)
    const confirmBox = page.querySelector<HTMLDialogElement>('.matchConfirm')!
    if ('concede' in d) return confirmBox.showModal()
    if ('concedeConfirm' in d) {
      confirmBox.close()
      return send({ id: g.id, version: g.version, concede: true })
    }
    if ('action' in d) return chooseAction(Number(d.action))
    if (selected !== null && !(e.target as HTMLElement).closest('dialog')) {
      selected = null
      render()
    }
  }
  initial.listen?.(receive)
  render()
  return () => {
    unbindDrag?.()
    page.onclick = page.onpointerover = page.onkeydown = null
  }
}
