import type { Context, Maybe } from './effect-engine.ts'
import type { Piece, Side, Game } from './game.ts'
import { djGroup, djHas, djEvents, sharedBook, type DJRule } from './dj-catalog.ts'
import { mem, board, ch, named, re, energy, lines } from './effect-selectors.ts'
const partners = (p: Side) => p.energy.filter((x) => x.type === 'Partner')
const vacant = (p: Side) => p.members.includes(null)
const human = (x: Maybe) => djGroup(x, '人間') || djGroup(x, '妖怪')
const hasSpark = (x: Piece) => lines(x).some((l) => l.startsWith('【スパーク】'))
export function thCostAvailable(p: Side, c: Piece, r: DJRule) {
  switch (r.op) {
    case 'judge':
      return !c.rest
    case 'handEntry':
    case 'protectTwo':
    case 'kaguyaMember':
    case 'bothRemove':
    case 'discardBuff':
      return !!p.hand.length
    case 'sparkEntry':
      return p.hand.some((x) => ch(x) && hasSpark(x))
    case 'supportGuard':
      return p.hand.some(ch)
    case 'partnerMember':
      return partners(p).some((x) => !x.rest)
    default:
      return true
  }
}
export function thAura(g: Game, p: Side, r: DJRule, add: (a?: number, d?: number) => void) {
  const e = p.entry,
    d = g.players[1 - p.seat],
    m = mem(p)
  const attacking = g.fight && (g.pending?.base.actor ?? g.actor) === p.seat
  switch (r.op) {
    case 'doubleAttack':
      if (attacking && e?.attacks === 2) add(2)
      break
    case 'firstBoard':
      if (attacking && e?.attacks === 1) add(Math.floor(board(p).length / 2))
      break
    case 'fairy':
      if (p.retire.length > d.retire.length && djGroup(e, '妖精')) add(1, 1)
      break
    case 'handPower':
      add(p.hand.length)
      break
    case 'sisters':
      if (named(e, 'メルラン', 'リリカ')) add(1)
      break
    case 'traits': {
      const n = Math.floor(new Set(p.retire.flatMap((x) => sharedBook.get(x.id)?.attributes ?? [])).size / 2)
      add(n, n)
      break
    }
    case 'fairies':
      for (const name of ['ルナチャイルド', 'スターサファイア']) if (m.some((x) => named(x, name))) add(2, 3)
      break
    case 'handArrival':
      add(e?.thHandTurn === g.turn ? 3 : 2)
      break
    case 'energyFour':
      if (p.energy.length >= 5) add(4)
      break
    case 'entryOneAura':
      add(1)
      break
    default:
      add()
  }
}
export function resolveTH(ctx: Context, r: DJRule) {
  const {
    s,
    p,
    d,
    c,
    e,
    h,
    ref,
    ask,
    pick,
    many,
    move,
    place,
    draw,
    enemy,
    kill,
    buff,
    pay,
    yes,
    discard,
    reveal,
    targets,
  } = ctx
  const group = (x: Maybe) => djGroup(x, r.group)
  const w = p.waiting.filter((x) => !djHas(x, 'waitingShield'))
  const own = mem(p).filter((x) => !x.thIgnore && !x.thBlank)
  const list = targets(d, mem(d))
  const foe = () => enemy(false, [d.entry])
  const names = [...r.line.matchAll(/《([^》]+)》/g)].map((x) => x[1])
  const match = (x: Piece) => named(x, ...names)
  const payHand = (cards = h, opt = true) => {
    const x = ctx.pickCost(cards, opt)
    if (!x) return false
    move(p, x, 'waiting', false, false)
    return true
  }
  const bottomSelf = () =>
    p.members.includes(c) && yes(p, '将支援角色放到牌底？') && move(p, c, 'bottom', false, false)
  const addHit = (n: number) => {
    if (e) e.hit = (e.hit ?? 0) + n
  }
  const stand = (x: Maybe) => {
    if (x) x.rest = false
  }
  const top = () => p.deck.at(-1)
  const set = (x: Maybe) => {
    if (x && !p.thLock) move(p, x, 'rebirth')
  }
  const grant = (x: Piece, n: number, a: number, b: number, name: string) => {
    x.mask = [n, a, b]
    x.cost = n
    x.attack = a
    x.defense = b
    x.name = name
    x.later = 'drop'
  }
  function deploy(cards: Piece[], prism = false) {
    let entry = false,
      members = 0
    const slots = cards.map((x, i) => {
      const opts = prism && members >= 2 ? [] : ['成员 1', '成员 2', '成员 3']
      if (prism && !entry) opts.unshift('参赛区')
      const z = ask(p, '放置 ' + (i + 1) + ' · ' + x.name, opts)!
      if (z === '参赛区') {
        entry = true
        return -1
      }
      members++
      return Number(z.slice(-1)) - 1
    })
    cards.forEach((x, i) => {
      if (slots[i] < 0) move(p, x, 'entry')
      else {
        if (r.op === 'dolls') ctx.maskOnArrival?.(x, () => grant(x, 1, 1, 1, '人形'))
        if (r.op === 'hecatia') ctx.maskOnArrival?.(x, () => grant(x, 7, 6, 8, 'ヘカーティア'))
        place(p, x, false, false, slots[i])
      }
    })
    if (entry) buff(p.entry, 3)
  }
  switch (r.op) {
    case 'comboHand':
      move(p, pick(h.filter((x) => ch(x) && lines(x).some((l) => l.includes('【Reコンボ】')))), 'entry')
      break
    case 'allyGuard':
      if (mem(d).filter(hasSpark).length >= 2) {
        buff(c, 1)
        const x = pick(own)
        if (x) x.shield = 'char'
      }
      break
    case 'remove':
      kill(enemy())
      break
    case 'discardDrawGroup':
      if (payHand(h.filter(group))) draw(p, 2)
      break
    case 'energyMemberTH':
      if (discard(pick(energy(p), true)) && e === c) place(p, c)
      break
    case 'returnEntry':
      if (group(e)) move(p, e, 'hand')
      break
    case 'noBlockGroup':
      if (e && group(e)) e.djBanNext = true
      break
    case 'retireGroup':
      buff(c, p.retire.filter(group).length)
      break
    case 'nine':
      if (
        kill(
          enemy(
            false,
            [d.entry, ...mem(d)].filter((x) => x?.attack === 9 || x?.defense === 9),
          ),
        ) &&
        e === c
      )
        discard(c)
      break
    case 'payAttack':
      if (pay(2)) addHit(2)
      break
    case 'seven':
      if (new Set(p.waiting.map((x) => x.name)).size >= 7) move(p, pick(w.filter(ch)), 'hand')
      break
    case 'cycleTwo': {
      const xs = many(h, 2, true)
      for (const x of xs) discard(x)
      draw(p, xs.length)
      break
    }
    case 'groupOne':
      if (group(ref)) addHit(1)
      break
    case 'drawTH':
      draw(p, 1)
      break
    case 'allKill':
      if (h.length && yes(p, '弃掉所有手牌？')) {
        for (const x of [...h]) discard(x)
        // Snapshot both boards before removing anything. Priority does not narrow an all-target effect.
        const victims = [p, d].map((u) => ({
          player: u,
          cards: [...mem(u), u.entry].filter(
            (x): x is Piece =>
              !!x && x !== c && (u === p ? !x.thIgnore && !x.thBlank : targets(u, [x], ch(c)).length > 0),
          ),
        }))
        for (const { player, cards } of victims) ctx.discardBoard!(player, cards)
      }
      break
    case 'fragile':
      buff(c, 3, -4)
      break
    case 'freezeTH': {
      const x = enemy()
      if (x) x.freeze = s.turn + (s.actor === p.seat ? 1 : 2)
      break
    }
    case 'returnGroup':
      move(
        p,
        pick(
          own.filter((x) => x !== c && group(x)),
          true,
        ),
        'hand',
      )
      break
    case 'bottomOne':
      if (group(ref) && bottomSelf()) addHit(1)
      break
    case 'dolls':
      deploy(many(w.filter(ch), 3, true, '按登场顺序选择人形'))
      break
    case 'bothDraw':
      for (const u of [ctx.P, ctx.D]) if (yes(u, '抽一张牌？')) draw(u, 1)
      break
    case 'swapTH': {
      if (e !== c) break
      const x = pick(
        h.filter((x) => ch(x) && match(x)),
        true,
      )
      if (x) {
        move(p, c, 'hand')
        move(p, x, 'entry')
      }
      break
    }
    case 'bottomOwn':
      move(p, pick([e]), 'bottom')
      break
    case 'bottomEntry':
      move(d, foe(), 'bottom')
      break
    case 'fox':
      move(p, pick(w.filter(group)), 'hand')
      break
    case 'swapEnemy': {
      const t = d.entry
      if (!t || !targets(d, [t]).length) break
      const x = enemy()
      if (!x) break
      const slot = d.members.indexOf(x)
      ctx.remove(d, x)
      place(d, t, false, false, slot)
      move(d, x, 'entry')
      break
    }
    case 'kaguya':
      if (named(ref, '輝夜')) buff(ref, 0, 1)
      break
    case 'standSelf':
      stand(c)
      break
    case 'paRevive':
      if (p.retire.includes(c)) move(p, c, 'entry')
      break
    case 'judge': {
      c.rest = true
      buff(e, 1)
      const x = pick([...h, ...energy(p)].filter(group), true, '公开以重置')
      if (x) {
        ctx.log(p, '公开 ' + x.name)
        stand(c)
      }
      break
    }
    case 'bottomEnd':
      if (pay(1)) move(p, c, 'bottom')
      break
    case 'declare': {
      const n = Number(
        ask(
          p,
          '宣言数字（1～9）',
          Array.from({ length: 9 }, (_, i) => String(i + 1)),
        ),
      )
      ctx.log(p, '宣言 ' + n)
      const x = reveal(p, 1)[0]
      if (ch(x) && x.cost === n) move(p, x, 'energy', true)
      else {
        discard(x)
        discard(c)
      }
      break
    }
    case 'exchangeEnergy': {
      if (!h.length) break
      const x = pick(
        energy(p).filter((z) => ch(z) && z.cost >= 3),
        true,
      )
      if (!x) break
      ctx.log(p, '公开 ' + x.name)
      const y = pick(h)
      if (y) {
        move(p, y, 'energy')
        move(p, x, 'hand', false, true, true)
      }
      break
    }
    case 'retirePower':
      buff(c, p.retire.length)
      break
    case 'topChargeTH':
      ctx.topEnergy(1)
      break
    case 'reduceEnergy': {
      let n = 0
      for (const u of [ctx.P, ctx.D]) {
        const xs = energy(u)
        if (xs.length <= 5) continue
        const keep: Piece[] = []
        while (keep.length < 5)
          keep.push(
            ask(
              u,
              '保留五张能量',
              xs.filter((x) => !keep.includes(x)),
            )!,
          )
        for (const x of xs)
          if (!keep.includes(x)) {
            move(u, x, 'waiting')
            n++
          }
      }
      buff(c, n)
      break
    }
    case 'setDiscard':
      if (payHand(r.group ? h.filter(group) : h) && !p.thLock) set(pick(p.waiting.filter(re)))
      break
    case 'handAttack':
    case 'lookCost':
    case 'lookDraw': {
      if (d.hand.length) ask(p, '查看对方手牌，点击任意卡继续', d.hand)
      if (r.op === 'lookDraw') {
        draw(p, 1)
        break
      }
      const x = pick(d.hand.filter(ch))
      if (x) {
        if (r.op === 'handAttack') {
          if (e === c) buff(c, x.attack - c.attack)
        } else move(p, pick(w.filter((z) => ch(z) && z.cost === x.cost)), 'hand')
      }
      break
    }
    case 'ignore':
      if (payHand()) {
        addHit(4)
        c.thIgnore = true
        c.shield = 'all'
      }
      break
    case 'millPower':
      if (yes(p, '将牌库顶送入休息室？')) {
        const x = top()
        discard(x)
        if (ch(x)) buff(c, x.cost, x.cost)
      }
      break
    case 'drawThreePower':
      draw(p, 1)
      buff(c, 3, 3)
      break
    case 'oneStats': {
      const x = foe()
      if (x) buff(x, 1 - x.attack, 1 - x.defense)
      break
    }
    case 'selfRemove':
      move(p, c, 'waiting', false, false)
      kill(enemy())
      break
    case 'discardBuff':
      if (payHand(h, false)) buff(c, 2)
      break
    case 'freezeEnergy':
      if (!h.length) {
        const xs = [...d.energy]
        for (let i = 0; i < 2 && xs.length; i++) {
          const x = ask(p, '选择不能重置的能量', xs)!
          x.freeze = s.turn + 1
          xs.splice(xs.indexOf(x), 1)
        }
      }
      break
    case 'blank': {
      const x = pick([...own, ...list])
      if (x) {
        x.thBlank = true
        x.shield = 'all'
      }
      break
    }
    case 'fairyBuff':
      if (own.some(match)) buff(c, 2, 3)
      break
    case 'fairyCycle':
      if ([...own, e].some((x) => x && match(x))) {
        discard(pick(h))
        draw(p, 1)
      }
      break
    case 'supportGuard':
      if (payHand(h.filter(ch), false)) {
        c.shield = 'all'
        c.thSupport = true
      }
      break
    case 'reviveLater':
    case 'reviveAttack':
      if (e === c) c.thRevive = r.op === 'reviveLater' ? 'any' : 'attack'
      break
    case 'returnSelf': {
      if (e !== c || !h.length) break
      const x = pick(own, true)
      if (x && payHand(h, false)) {
        discard(x)
        move(p, c, 'hand')
      }
      break
    }
    case 'allDraw':
      if (h.length && yes(p, '弃掉所有手牌？')) {
        for (const x of [...h]) discard(x)
        draw(p, 2)
      }
      break
    case 'humanDraw':
      if (own.some(human)) draw(p, 1)
      break
    case 'restAll': {
      const n = p.energy.filter((x) => !x.rest).length
      if (n && pay(n)) addHit(5)
      break
    }
    case 'payOneTH':
      if (pay(1)) addHit(1)
      break
    case 'cancelEntry':
      if (p.waiting.includes(c) && pay(2)) move(p, c, 'entry')
      break
    case 'protectTwo':
      if (payHand(h, false)) for (const x of many(own, 2)) x.shield = 'char'
      break
    case 'standOne':
      stand(pick(own))
      break
    case 'standPartners':
      for (const x of partners(p)) stand(x)
      break
    case 'replaceTH': {
      const x = pick(w.filter(match), true)
      if (x) {
        move(p, x, 'entry')
        kill(
          enemy(
            false,
            list.filter((z) => z.rest),
          ),
        )
      }
      break
    }
    case 'entryBoth':
      buff(e, 1, 1)
      break
    case 'playNamed':
      place(p, pick(h.filter(match)))
      break
    case 'plusTwo':
      buff(c, 2)
      break
    case 'plusThree':
      buff(c, 3)
      break
    case 'entryOne':
      buff(e, 1)
      break
    case 'returnDefense':
      if (payHand())
        move(
          p,
          pick(
            p.waiting.filter((x) =>
              lines(x).some(
                (l) => l.startsWith('【キャンセル】') || (ch(x) && l.startsWith('【ブロッカー】')),
              ),
            ),
          ),
          'hand',
        )
      break
    case 'emptySelf':
      if (e === c && vacant(p) && yes(p, '移动至空位？')) place(p, c, true)
      break
    case 'plusOne':
      buff(c, 1)
      break
    case 'sacrificeRest':
      if (discard(pick(own, true)))
        kill(
          enemy(
            false,
            list.filter((x) => x.rest),
          ),
        )
      break
    case 'setEnergy':
      if (!p.thLock) set(pick(p.energy.filter(re), true))
      break
    case 'reviveTH':
      place(p, pick(w.filter(ch), true))
      break
    case 'handThenMember': {
      const x = pick(h.filter(ch), true)
      if (x && e === c) {
        ctx.remove(p, c)
        move(p, x, 'entry')
        place(p, c)
      }
      break
    }
    case 'endMember':
      buff(e, -4)
      place(p, c)
      s.force = true
      break
    case 'chargeAny':
      move(p, pick([...own, ...w], true), 'energy', true)
      break
    case 'rebirthEnergy':
      if (bottomSelf()) move(p, pick(p.rebirth, true), 'energy', true)
      break
    case 'moveReveal':
      if (e === c && vacant(p) && yes(p, '移动至空位并公开两张？')) {
        place(p, c, true)
        const xs = reveal(p, 2),
          x = pick(xs)
        for (const y of xs) move(p, y, x === y ? 'hand' : 'waiting', false, true, true)
        if (djGroup(x, '人間')) move(p, pick(p.waiting), 'energy', true)
      }
      break
    case 'millNamed':
      move(p, c, 'waiting', false, false)
      {
        const x = top()
        discard(x)
        if (x && match(x)) ctx.topEnergy(1)
      }
      break
    case 'retireCharge':
      if (move(p, pick(own, true), 'retire')) move(p, pick(p.retire), 'energy', true)
      break
    case 'minusThree':
      buff(foe(), -3)
      break
    case 'payOneTwo':
      if (pay(1)) addHit(2)
      break
    case 'kaguyaMember':
      if (payHand(h, false) && named(e, '輝夜')) place(p, c, true)
      break
    case 'leaveDraw':
      if (p.members.includes(c) && yes(p, '将支援角色送入休息室？')) {
        discard(c)
        draw(p, 1)
      }
      break
    case 'entryFriends':
      move(p, c, 'entry')
      if (own.some(match)) buff(c, 2)
      break
    case 'sparkEntry':
      if (
        payHand(
          h.filter((x) => ch(x) && hasSpark(x)),
          false,
        )
      )
        move(p, c, 'entry')
      break
    case 'swapRetireTH':
      if (e && !e.thIgnore && p.retire.includes(c)) {
        move(p, e, 'retire')
        move(p, c, 'entry')
        c.later = 'drop'
      }
      break
    case 'waitingEntry':
      move(p, c, 'entry')
      break
    case 'partnerMember': {
      const x = pick(partners(p).filter((z) => !z.rest))
      if (x) {
        x.rest = true
        place(p, c, true)
      }
      break
    }
    case 'revealMember': {
      const xs = reveal(p, 2),
        x = pick(xs.filter(ch), true)
      if (x) place(p, x)
      for (const y of xs) if (y !== x) discard(y)
      break
    }
    case 'handEntry':
      if (payHand(h, false)) move(p, pick(h.filter(ch)), 'entry')
      break
    case 'moonCycle':
      if (e && match(e) && move(p, pick(h, true), 'bottom')) draw(p, 1)
      break
    case 'bottomPartners':
      if (bottomSelf()) for (const x of many(partners(p), 2)) stand(x)
      break
    case 'enemyCopy': {
      const copies = (x: Piece) => djEvents(x, 'spark').some((z) => z.op === 'enemyCopy')
      const options = d.retire.filter(ctx.hasSpark)
      // A numeric reference belongs only to the continuing branch, never to fruit copies.
      const left = typeof ctx.reference === 'number' ? ctx.reference : undefined
      const x = left
        ? options.find(copies)
        : pick(left === 0 ? options.filter((x) => !copies(x)) : options, true, '复制对方退场区的闪光')
      if (!x) break
      if (!copies(x)) {
        ctx.enqueueSpark(p, c, x)
        break
      }
      let n = left
      if (n === undefined) {
        const count = (u: Side, title: string, max: number) =>
          Number(ask(u, title, ['循环次数'], false, false, '', null, false, undefined, undefined, true, max))
        const proposed = count(ctx.P, '声明复制循环次数', Number.MAX_SAFE_INTEGER)
        n = count(ctx.D, '同意 ' + proposed + ' 次或指定提前中断次数', proposed)
        ctx.log(ctx.P, '声明复制循环 ' + proposed + ' 次')
        ctx.log(ctx.D, n === proposed ? '同意循环' : '在 ' + n + ' 次后中断')
      }
      if (!n) break
      const response = [p, d].some((u) =>
        u.hand.some(
          (z) => sharedBook.get(z.id)?.cancel || lines(z).some((l) => l.startsWith('【キャンセル】')),
        ),
      )
      const extra = p.rebirth.some((z) => !z.mask && sharedBook.get(z.id)?.templates.includes('extra'))
      ctx.enqueueSpark(p, c, x, undefined, response || extra ? n - 1 : 0)
      break
    }
    case 'noName': {
      const x = foe()
      if (x) x.thNoName = true
      break
    }
    case 'guardHuman': {
      const x = pick(own.filter(human))
      if (x) x.shield = 'char'
      break
    }
    case 'prism':
      deploy(many(h.filter(match), 3, true, '按登场顺序选择角色'), true)
      break
    case 'flipAll':
      for (const x of own) {
        x.mask = [1, 1, 1]
        x.name = ''
        x.cost = x.attack = x.defense = 1
        x.shield = 'char'
        x.thFlip = true
      }
      s.force = true
      break
    case 'twoCheap':
      for (const x of many(
        list.filter((z) => z.cost <= 2),
        2,
      ))
        kill(x)
      break
    case 'namedTwo':
      if (ref && match(ref)) addHit(2)
      break
    case 'bothRemove':
      if (payHand(h, false)) {
        move(p, c, 'waiting', false, false)
        kill(enemy())
      }
      break
    case 'memberPower':
      if (discard(pick(own, true))) buff(c, 2)
      break
    case 'moonReplace':
      if (
        move(
          p,
          pick(
            w.filter((x) => djGroup(x, '紺珠伝')),
            true,
          ),
          'energy',
          true,
        )
      )
        move(p, pick(h.filter(match), true), 'entry')
      break
    case 'takeGroup':
      if (pay(2)) move(p, pick(w.filter(group)), 'hand')
      break
    case 'getRe':
      move(p, pick(w.filter(re)), 'hand')
      break
    case 'makePA':
      if (energy(p).length >= 2) {
        const xs = many(energy(p), 2, true, '选择两张能量', true)
        if (xs.length === 2) {
          for (const x of xs) discard(x)
          s.djPartnerAttack = true
        }
      }
      break
    case 'bothTwo':
      buff(c, 2, 2)
      break
    case 'hecatia':
      d.thLock = true
      deploy(many(w.filter(group), 2, true, '按登场顺序选择角色'))
      break
    case 'addAttack': {
      const x = foe()
      if (x) buff(c, x.mask?.[1] ?? sharedBook.get(x.id)?.printed?.attack ?? x.attack)
      break
    }
    case 'changeEntry': {
      const x = pick(own.filter(match), true)
      if (x && e === c) {
        ctx.remove(p, c)
        move(p, x, 'entry')
        place(p, c, true)
      }
      break
    }
    case 'restPower':
      kill(
        enemy(
          false,
          list.filter((x) => x.rest),
        ),
      )
      buff(c, 2)
      break
    case 'animal': {
      buff(c, 2)
      if (vacant(p)) {
        const x = pick(p.waiting.filter(ch), true)
        if (x) {
          ctx.maskOnArrival?.(x, () => grant(x, 1, 1, 1, '動物'))
          place(p, x, true)
        }
      }
      break
    }
    case 'setDraw':
      if (p.waiting.includes(c)) set(c)
      draw(p, 1)
      break
    case 'chargeWait':
      move(p, pick(w), 'energy', true)
      break
    case 'rescue':
      if (ref && p.waiting.includes(ref) && yes(p, '回收 ' + ref.name + '？')) move(p, ref, 'hand')
      break
    case 'returnRe':
      move(p, pick(p.rebirth), 'hand')
      break
    case 'humanPower':
      if (djGroup(e, '吸血鬼') || djGroup(e, '人間')) buff(e, 1)
      break
    case 'entryDoll': {
      const x = pick(w.filter(ch))
      if (x) {
        ctx.maskOnArrival?.(x, () => grant(x, 6, 6, 6, '人形'))
        move(p, x, 'entry')
      }
      break
    }
    case 'bottomBoth':
      if (move(p, pick(own, true), 'bottom')) move(d, enemy(), 'bottom')
      break
    case 'energyBoth':
      buff(c, p.energy.length, p.energy.length)
      break
    case 'topSpark':
      if (c === e && energy(p).length) {
        const x = pick(energy(p), true)
        if (x) {
          discard(c)
          discard(x)
          move(p, pick(p.waiting.filter((z) => ch(z) && !djGroup(z, '現人神') && ctx.hasSpark(z))), 'deck')
        }
      }
      break
    case 'koishi': {
      const x = top()
      discard(x)
      if (re(x)) {
        if (!p.thLock) {
          move(p, c, 'rebirth')
          if (p.rebirth.includes(c)) {
            c.mask = [0, 0, 0]
            c.type = 'Rebirth'
            c.name = ''
            c.thCombo = true
          }
        }
      } else place(p, c)
      break
    }
    case 'lookTop':
      ask(p, '查看牌库顶', p.deck.slice(-1))
      break
    case 'choose':
      if (pick(['弃妖怪并移除成员', '本回合 ATK +3']) === '本回合 ATK +3') buff(c, 3)
      else if (discard(pick(own.filter(group), true))) kill(enemy())
      break
    case 'silence':
      d.thSilence = true
      break
    case 'lookThree':
      if (group(ref)) {
        addHit(2)
        const xs = p.deck.slice(-3),
          x = pick(xs)
        for (const y of xs) move(p, y, x === y ? 'hand' : 'waiting')
      }
      break
    case 'removeThree':
      kill(enemy())
      buff(c, 3)
      break
    case 'bottomReveal': {
      const xs = many(own.filter(group), 2, true, '按放入牌底顺序选择')
      for (const x of xs) move(p, x, 'bottom')
      const ys = reveal(p, xs.length)
      deploy(ys.filter(ch))
      for (const y of ys.filter(re)) move(p, y, 'hand', false, true, true)
      break
    }
    case 'freezePartner': {
      const x = pick(partners(d))
      if (x) {
        x.rest = true
        x.freeze = s.turn + (s.actor === p.seat ? 1 : 2)
      }
      break
    }
    case 'waitingFour':
      move(p, c, 'entry')
      buff(c, 4)
      break
    case 'toEnergy':
      if (ref && p.waiting.includes(ref)) move(p, ref, 'energy', true)
      break
    case 'copyThree': {
      const xs = reveal(p, 3),
        x = pick(xs.filter((z) => ch(z) && ctx.hasSpark(z)))
      if (x) ctx.enqueueSpark(p, c, x)
      for (const y of xs) discard(y)
      break
    }
    default:
      throw Error('Unknown TH operation ' + r.op)
  }
}
