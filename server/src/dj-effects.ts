import { EffectRegistry, type Context, type Maybe } from './effect-engine.ts'
import { board, ch, energy, mem, named, re } from './effect-selectors.ts'
import { djEvents, djGroup, djGrowth, djHas, djRules, type DJRule } from './dj-catalog.ts'
import type { Action, Game, Piece, Side } from './game.ts'

const partners = (p: Side) => p.energy.filter((x) => x.type === 'Partner')
const freePartners = (p: Side) => partners(p).filter((x) => !x.rest)
const rested = (p: Side) => partners(p).filter((x) => x.rest).length
const vacancy = (p: Side) => mem(p).length < 3
export function djValid(p: Side, r: DJRule) {
  if (r.combo !== undefined && !p.rebirth.some((x) => !r.combo || named(x, r.combo))) return false
  const group = r.levelGroup
  return (
    !r.level ||
    board(p).filter((x) => !group || (group === '【のびしろ】' ? djGrowth(x) : djGroup(x, group))).length >=
      r.level
  )
}
export function djBlock(p: Side, c: Piece) {
  return djEvents(c, 'block').some((r) => !r.group || djGroup(p.entry, r.group))
}
export function djSpecial(p: Side, c: Piece) {
  return (
    !p.entry?.blocks &&
    djEvents(p.entry, 'aura').some((r) => r.op === 'specialBlock' && djValid(p, r) && djGroup(c, r.group))
  )
}
export function djLocked(d: Side) {
  return mem(d).some((m) => djEvents(m, 'aura').some((r) => r.op === 'lock' && djValid(d, r)))
}
export function djActions(g: Game, p: Side): Action[] {
  const out: Action[] = []
  for (const zone of ['members', 'entry', 'waiting', 'hand'] as const) {
    for (const c of [p[zone]].flat()) {
      if (!c) continue
      for (const r of djEvents(c, 'skill')) {
        const tag = {
          members: 'メンバー',
          entry: 'エントリー',
          waiting: '控え室',
          hand: '手札',
        }[zone]
        if (
          !r.line.split('：')[0].includes('【' + tag + '】') ||
          !djValid(p, r) ||
          (r.once && c.used === g.turn) ||
          r.cost > p.energy.filter((x) => !x.rest).length
        )
          continue
        const n =
          r.op === 'partnerRemove'
            ? 2
            : ['partnerDraw', 'partnerBoost', 'partnerCharge'].includes(r.op)
              ? 1
              : 0
        if (n > freePartners(p).length) continue
        if (['discardDraw', 'discardBoost', 'fullDraw'].includes(r.op) && !p.hand.length) continue
        if (['doubleRevive', 'fill'].includes(r.op) && !mem(p).length) continue
        if (r.op === 'energyMember' && !vacancy(p)) continue
        if (
          ['discardRemove', 'protectOthers'].includes(r.op) &&
          p.hand.filter((x) => djGroup(x, r.group)).length < (r.op === 'discardRemove' ? 2 : 1)
        )
          continue
        out.push({
          kind: 'skill',
          source: c.key,
          zone,
          cost: r.cost,
          label: '发动 ' + c.name + ' · ' + tag + ' #' + c.key,
          ability: { id: c.id, name: c.name, text: r.line, optional: true },
        })
      }
    }
  }
  return out
}
export function djAuras(g: Game, p: Side) {
  const out: { source: Piece; aura: { attack: number; defense: number } }[] = []
  const e = p.entry,
    d = g.players[1 - p.seat]
  // Waiting-room protection is checked when building the eligible targets.
  for (const source of [e, ...mem(p), ...p.rebirth]) {
    if (!source) continue
    for (const r of djEvents(source, 'aura')) {
      if (!djValid(p, r)) continue
      if (
        r.line.startsWith('【永】【エントリー】')
          ? source !== e
          : r.line.startsWith('【永】【メンバー】')
            ? !p.members.includes(source)
            : !p.rebirth.includes(source)
      )
        continue
      const add = (attack = 0, defense = 0) => out.push({ source, aura: { attack, defense } })
      switch (r.op) {
        case 'oneBoth':
          add(1, 1)
          break
        case 'twoThree':
          add(2, 3)
          break
        case 'twoOne':
          add(2, 1)
          break
        case 'two':
          add(2)
          break
        case 'three':
          add(3)
          break
        case 'growthFour':
          add(4, 4)
          break
        case 'rebirthCount':
          add(3 + 2 * Math.floor(p.rebirth.length / 2))
          break
        case 'vacancy':
        case 'memberVacancy':
        case 'vacancyTwo':
          if (vacancy(d)) add(r.op === 'vacancyTwo' ? 2 : 1)
          break
        case 'ownVacancy':
          if (vacancy(p)) add(2, 1)
          break
        case 'restPartners':
          if (rested(p) >= 3) add(2)
          break
        case 'restMembers':
          if (mem(p).filter((m) => m.rest).length >= 3) add(1, 1)
          break
        case 'firstThree':
        case 'firstOne':
          if (g.fight === 1) add(r.op === 'firstThree' ? 3 : 1)
          break
        case 'firstFour':
        case 'firstFive':
          if (g.fight && e?.attacks === 1 && (g.pending?.base.actor ?? g.actor) === p.seat)
            add(r.op === 'firstFour' ? 4 : 5)
          break
        case 'lock':
        case 'specialBlock':
        case 'untargetable':
          add()
          break
        default:
          throw Error('Unknown DJ aura ' + r.op)
      }
    }
  }
  return out
}
export const djPrograms = new EffectRegistry<Context>()
function resolveDJ(ctx: Context, r: DJRule) {
  const { p, c, d, e, h, ref, move, place, draw, discard, kill, buff, enemy, own, pick, yes, pay, s } = ctx
  const group = (x: Maybe) => djGroup(x, r.group)
  const waiting = () => p.waiting.filter((x) => !djHas(x, 'waitingShield'))
  const many = (list: Piece[], n: number, opt = false, title = '选择目标') => {
    const result: Piece[] = []
    while (result.length < n) {
      const x = pick(
        list.filter((y) => !result.includes(y)),
        opt,
        title,
      )
      if (!x) break
      result.push(x)
    }
    return result
  }
  const removeEnemies = (n: number, board = false) => {
    const picked: Piece[] = []
    while (picked.length < n) {
      const x = enemy(
        false,
        [...mem(d), ...(board ? [d.entry] : [])].filter((y) => y && !picked.includes(y)),
      )
      if (!x) break
      picked.push(x)
    }
    for (const x of picked) kill(x)
  }
  const payCards = (list: Piece[], n = 1, opt = true, to: 'waiting' | 'bottom' = 'waiting') => {
    if (list.length < n) return false
    const first = ctx.pickCost(list, opt)
    if (!first) return false
    const cards = [
      first,
      ...many(
        list.filter((x) => x !== first),
        n - 1,
        false,
        '选择费用',
      ),
    ]
    for (const x of cards) move(p, x, to, false, false)
    return true
  }
  const restPartners = (n: number, opt = false) => {
    const list = freePartners(p)
    if (list.length < n || (opt && !yes(p, '横置 ' + n + ' 张伙伴？'))) return false
    for (const x of many(list, n, false, '选择伙伴费用')) x.rest = true
    return true
  }
  const ready = (list: Piece[], n = 1) => {
    for (const x of many(list, n)) x.rest = false
  }
  const bottom = () => p.members.includes(c) && !!move(p, c, 'bottom', false, false)
  const bottomOpt = () => p.members.includes(c) && yes(p, '将 ' + c.name + ' 放回牌底？') && bottom()
  const cycle = (n = 1) => {
    draw(p, n)
    discard(ctx.pickCost(h))
  }
  const protect = (x: Maybe) => {
    if (x) x.shield = 'all'
  }
  const hit = (x: Maybe, n: number) => {
    if (x) x.hit = (x.hit ?? 0) + n
  }
  const charge = (n: number) => {
    for (const x of many(waiting(), n)) move(p, x, 'energy', true)
  }
  const groupEntry = () => pick(group(e) ? [e] : [])
  const setName = r.line.match(/《([^》]+)》/)?.[1] ?? ''
  const deployMany = (n: number, { optional = false, empty = false, rest = false } = {}) => {
    const cards = many(waiting().filter(group), n, optional, '按登场顺序选择角色')
    let slots = [0, 1, 2].filter((i) => !empty || !p.members[i])
    const positions = cards.map((x) => {
      const label = pick(
        slots.map((i) => '成员 ' + (i + 1)),
        false,
        '放置 ' + x.name,
      )!
      const i = Number(label.slice(-1)) - 1
      if (empty) slots = slots.filter((j) => j !== i)
      return i
    })
    cards.forEach((x, i) => place(p, x, empty, rest, positions[i]))
  }
  const swapMembers = (n: number, opt: boolean, rest = false) => {
    const pairs: { old: Piece; next: Piece; slot: number }[] = []
    while (pairs.length < n) {
      const hand = h.filter((x) => ch(x) && !pairs.some((z) => z.next === x))
      if (!hand.length) break
      const old = pick(
        mem(p).filter((x) => !pairs.some((z) => z.old === x)),
        opt,
        '选择交换的成员',
      )
      if (!old) break
      const next = pick(hand, false, '选择换入成员 ' + (p.members.indexOf(old) + 1))!
      pairs.push({ old, next, slot: p.members.indexOf(old) })
    }
    ctx.exchangeMembers(pairs, rest)
  }
  const swapRetire = (list: Piece[]) => {
    if (e !== c) return
    const x = pick(list)
    if (x) {
      move(p, c, 'retire')
      move(p, x, 'entry')
    }
  }
  switch (r.op) {
    case 'boostBoth':
      buff(pick([e]), 2, 2)
      break
    case 'reviveBoost':
      if (vacancy(p) && place(p, pick(waiting().filter(group)), true)) buff(c, 1)
      break
    case 'bottomEnemy':
      if (payCards(mem(p))) move(d, enemy(false, [d.entry]), 'bottom')
      break
    case 'removeBan':
      removeEnemies(2)
      c.noBlock = true
      break
    case 'energyMember':
      if (place(p, c, true) && vacancy(d)) place(p, pick(energy(p).filter(group)))
      break
    case 'forceEntry':
      if (energy(p).length >= 5) move(d, enemy(), 'entry')
      break
    case 'bottomCharge':
      if (vacancy(d) && bottomOpt()) charge(2)
      break
    case 'toEmpty':
      if (e === c) ctx.optionalSlot(true)
      break
    case 'bottomDrawCharge':
      if (bottomOpt()) {
        draw(p)
        ctx.topEnergy(1, false)
      }
      break
    case 'dropTwo':
      for (const x of many(mem(p), 2, true)) discard(x)
      break
    case 'charge':
      ctx.topEnergy(1)
      break
    case 'energySweep': {
      const n = Math.floor(energy(p).length / 3)
      removeEnemies(n)
      if (p.entry === c) buff(c, n)
      break
    }
    case 'retireSwap':
      if (payCards(h.filter(group))) swapRetire(p.retire.filter((x) => named(x, setName)))
      break
    case 'reviveGroup':
      place(p, pick(waiting().filter(group), true))
      break
    case 'restGroup':
      place(p, pick(waiting().filter(group)), false, true)
      break
    case 'emptyRevive':
      if (vacancy(p)) place(p, pick(waiting().filter(ch), true), true)
      break
    case 'discardBoost':
      if (payCards(h, 1, false)) buff(pick([e]), 1)
      break
    case 'cycle':
      cycle()
      break
    case 'revive':
      place(p, pick(waiting().filter(ch), true))
      break
    case 'cycleProtect':
      cycle()
      protect(own())
      break
    case 'discardBoth':
      if (payCards(h.filter(ch))) buff(c, 4, 4)
      break
    case 'chargeTwo':
      charge(2)
      break
    case 'restPair':
      if (bottomOpt()) deployMany(2, { optional: true, rest: true })
      break
    case 'defend':
      buff(c, 0, 2)
      break
    case 'boostOne':
      buff(pick([e]), 1)
      break
    case 'partnerRemove':
      if (restPartners(2)) {
        kill(enemy())
        buff(c, 2)
      }
      break
    case 'partnerDraw':
      if (restPartners(1)) {
        discard(c)
        draw(p)
      }
      break
    case 'partners':
      ready(partners(p), 2)
      break
    case 'partnerCycle':
      ready(partners(p), 2)
      cycle()
      break
    case 'partnerCharge':
      if (restPartners(1)) move(p, pick(waiting().filter(group)), 'energy', true)
      break
    case 'bottomReady':
      move(p, c, 'bottom')
      ready(p.energy)
      break
    case 'partnerBoost':
      if (restPartners(1)) buff(groupEntry(), rested(p) >= 3 ? 2 : 1)
      break
    case 'choiceDefense':
      if (pick(['重置全部伙伴', '自身 DEF +2']) === '重置全部伙伴')
        partners(p).forEach((x) => (x.rest = false))
      else buff(c, 0, 2)
      break
    case 'setPair':
      if (ctx.behind) {
        const list = waiting().filter(re)
        const x = pick(
          list.filter((y) => named(y, setName)),
          true,
          '设置 ' + setName,
        )
        const y = pick(
          list.filter((y) => y !== x),
          true,
          '设置任意 Re',
        )
        move(p, x, 'rebirth')
        move(p, y, 'rebirth')
      }
      break
    case 'bottomSet':
      if (bottom()) move(p, pick(waiting().filter((x) => re(x) && named(x, setName))), 'rebirth')
      break
    case 'weaken':
      buff(enemy(false, [d.entry]), -2)
      break
    case 'restDefend': {
      const x = enemy()
      if (x) x.rest = true
      buff(c, 0, 2)
      break
    }
    case 'discardCharge':
      if (payCards(h) && c === e) move(p, c, 'energy')
      break
    case 'returnSet':
      if (payCards(h, 1, true, 'bottom')) move(p, pick(p.rebirth, true), 'hand')
      break
    case 'retireCount':
      buff(c, p.retire.filter(group).length)
      break
    case 'entryCharge':
      move(p, pick([e]), 'energy', true)
      break
    case 'showRe': {
      const x = ctx.pickCost(h.filter(re), true)
      if (x) {
        ctx.log(p, '公开 ' + x.name)
        buff(c, 2, 3)
      }
      break
    }
    case 'handEntry':
      ctx.log(p, '公开 ' + c.name)
      move(p, c, 'entry')
      break
    case 'returnSelf':
      move(p, c, 'hand')
      break
    case 'payReturn':
      if (pay(2)) move(p, pick(waiting().filter(group)), 'hand')
      break
    case 'bottomDiscard':
      if (
        h.length &&
        p.members.includes(c) &&
        yes(p, '回牌底并弃一张手牌？') &&
        bottom() &&
        payCards(h, 1, false)
      )
        ready(mem(p))
      break
    case 'deploySelf':
      place(p, c)
      break
    case 'groupBoth':
      buff(groupEntry(), 1, 1)
      break
    case 'energyReturn':
      if (payCards(energy(p))) move(p, pick(waiting().filter(ch)), 'hand')
      break
    case 'draw':
      draw(p)
      break
    case 'chargeSelf':
      if (p.waiting.includes(c)) move(p, c, 'energy')
      break
    case 'returnPair':
      if (payCards(h, 2)) for (const x of many(p.rebirth, 2)) move(p, x, 'hand')
      break
    case 'discardDraw':
      if (payCards(h, 1, false)) draw(p, 2)
      break
    case 'protectReturn': {
      const x = own()
      if (x) {
        protect(x)
        x.later = 'return'
      }
      break
    }
    case 'bounce':
      move(p, own(true), 'hand')
      break
    case 'convert':
      if (s.fight === 1) s.djPartnerAttack = true
      break
    case 'enemyEnergy':
      move(d, enemy(), 'energy')
      break
    case 'swapMany':
      if (!vacancy(p)) swapMembers(3, true)
      break
    case 'emptyGroup':
      if (vacancy(p)) place(p, pick(waiting().filter(group)), true)
      break
    case 'swapRest':
      swapMembers(1, false, true)
      break
    case 'drawCharge':
      draw(p, 2)
      move(p, pick(h.filter((x) => x.type !== 'Partner')), 'energy', true)
      break
    case 'payOne':
      if (pay(2)) hit(ref, 1)
      break
    case 'discardBounce':
      if (payCards(h)) move(p, own(), 'hand')
      break
    case 'swap':
      swapMembers(1, true)
      break
    case 'swapGrowth':
      if (e === c) {
        const x = pick(h.filter(djGrowth), true)
        if (x) {
          move(p, c, 'hand')
          move(p, x, 'entry')
          buff(x, 2)
        }
      }
      break
    case 'doubleCharge':
      ctx.topEnergy(2)
      break
    case 'removeBoard':
      if (ctx.r >= 3) removeEnemies(1, true)
      break
    case 'sweep':
      removeEnemies(ctx.r, true)
      break
    case 'readySweep':
      if (vacancy(d)) {
        ready(mem(p))
        removeEnemies(2)
      }
      break
    case 'vacancyDraw':
      if (vacancy(d)) draw(p)
      break
    case 'discardSet':
      if (payCards(h.filter(group))) move(p, pick(waiting().filter(re)), 'rebirth')
      break
    case 'chargeWaiting':
      charge(1)
      break
    case 'pairRemove':
      if (payCards(mem(p), 2)) kill(enemy())
      break
    case 'remove':
      kill(enemy())
      break
    case 'removeTwo':
      removeEnemies(2)
      break
    case 'deployGroup':
      if (vacancy(d)) place(p, pick(h.filter(group), true))
      break
    case 'returnVacancy':
      if (vacancy(d) && p.members.includes(c) && yes(p, '将自身返回手牌？')) move(p, c, 'hand')
      break
    case 'doubleRevive':
      if (payCards(mem(p), 1, false)) {
        ctx.millTop()
        deployMany(2)
        buff(c, 2)
      }
      break
    case 'swapEntry':
      if (p.members.includes(c) && payCards(h)) {
        const x = pick([e])
        if (x) {
          const slot = p.members.indexOf(c)
          ctx.remove(p, c)
          place(p, x, false, false, slot)
          move(p, c, 'entry')
        }
      }
      break
    case 'retireGrowth':
      swapRetire(p.retire.filter(djGrowth))
      break
    case 'fill':
      if (payCards(mem(p), 1, false)) deployMany(3 - mem(p).length, { empty: true })
      break
    case 'defenseThree':
      buff(c, 0, 3)
      break
    case 'drawCycle':
      cycle(2)
      break
    case 'millReady':
      if (bottom()) {
        ctx.millTop()
        ready(energy(p))
      }
      break
    case 'pairHit':
      if (payCards(mem(p), 2)) hit(c, 2)
      break
    case 'groupTwo':
      buff(groupEntry(), 2)
      break
    case 'partnerBan':
      if (restPartners(3, true)) {
        buff(c, 3)
        c.noBlock = true
      }
      break
    case 'bottomProtect':
      if (bottomOpt()) {
        ready(partners(p))
        protect(own())
      }
      break
    case 'bottomGrowth':
      if (bottomOpt()) for (const x of many(waiting().filter(djGrowth), 2)) move(p, x, 'hand')
      break
    case 'partnerReturn':
      if (restPartners(3, true)) {
        move(p, pick(waiting()), 'hand')
        buff(c, 2)
      }
      break
    case 'dropDefend':
      if (payCards(mem(p))) buff(c, 0, 2)
      break
    case 'restCycle':
      if (restPartners(1, true)) {
        cycle()
        buff(c, 3)
      }
      break
    case 'removeEntry':
      kill(enemy(false, [d.entry]))
      break
    case 'boostSelf':
      buff(c, 2)
      break
    case 'choiceRest':
      if (pick(['重置两张伙伴', '横置对方成员']) === '重置两张伙伴') ready(partners(p), 2)
      else {
        const x = enemy()
        if (x) x.rest = true
      }
      break
    case 'bottomPartners':
      if (bottomOpt()) ready(partners(p), 2)
      break
    case 'hitOne':
      hit(ref, 1)
      break
    case 'optionalCharge':
      move(p, pick(waiting().filter(ch), true), 'energy', true)
      break
    case 'groupBottom':
      if (payCards(mem(p).filter(group), 1, true, 'bottom')) buff(c, 2)
      break
    case 'growthBoost':
      if (mem(p).some(djGrowth)) buff(c, 2, 2)
      break
    case 'deployEntry':
      if (bottom()) place(p, groupEntry())
      break
    case 'dropMember':
      discard(own())
      break
    case 'memberCharge':
      move(p, pick(mem(p).filter(group), true), 'energy', true)
      break
    case 'groupReturn':
      if (move(p, ctx.pickCost(waiting().filter(group), true), 'hand')) buff(c, 2)
      break
    case 'protect':
      protect(own())
      break
    case 'cycleOne':
      cycle()
      buff(c, 1)
      break
    case 'returnCycle':
      move(p, pick(waiting().filter(ch)), 'hand')
      discard(ctx.pickCost(h))
      break
    case 'discardRemove':
      if (payCards(h.filter(group), 2, false)) kill(enemy())
      break
    case 'protectOthers':
      if (payCards(h.filter(group), 1, false))
        mem(p)
          .filter((x) => x !== c)
          .forEach(protect)
      break
    case 'waitingEntry':
      move(p, c, 'entry')
      buff(c, 3)
      break
    case 'discardGrowth':
      if (payCards(h.filter(djGrowth), 2)) draw(p, 2)
      break
    case 'boostTwo':
      buff(pick([e]), 2)
      break
    case 'banNext': {
      const x = groupEntry()
      if (x) x.djBanNext = true
      break
    }
    case 'payTwo':
      if (pay(2)) hit(ref, 2)
      break
    case 'bounceBoost':
      move(p, pick(mem(p).filter(group)), 'hand')
      buff(c, 2)
      break
    case 'bottomBan':
      if (bottomOpt() && ref) {
        hit(ref, 3)
        ref.noBlock = true
      }
      break
    case 'deploySwap':
      if (place(p, ctx.pickCost(h.filter(group), true))) {
        swapMembers(1, false)
        buff(c, 2)
      }
      break
    case 'chargeHand':
      for (const x of many(
        h.filter((x) => x.type !== 'Partner'),
        2,
        true,
      ))
        move(p, x, 'energy', true)
      break
    case 'bottomBounce':
      if (bottomOpt()) move(p, own(), 'hand')
      break
    case 'growthEntry':
      if (ref === p.entry) buff(ref, 2)
      break
    case 'bounceGroup':
      move(p, pick(mem(p).filter(group), true), 'hand')
      break
    case 'removeRested':
      kill(
        enemy(
          false,
          mem(d).filter((x) => x.rest),
        ),
      )
      break
    case 'returnCharacter':
      move(p, pick(waiting().filter(ch), true), 'hand')
      break
    case 'bottomPartner':
      if (r.event === 'skill' ? bottom() : bottomOpt()) ready(partners(p))
      break
    case 'readyBoth':
      ready(p.energy)
      buff(c, 1, 1)
      break
    case 'bottomBoost':
      if (payCards(mem(p), 1, true, 'bottom')) buff(c, 1, 2)
      break
    case 'partner':
      ready(partners(p))
      break
    case 'bottomRemove':
      if (bottomOpt()) kill(enemy())
      break
    case 'bottomDeploy':
      if (bottomOpt()) {
        place(p, pick(waiting().filter(ch)), false, true)
        hit(ref, 2)
      }
      break
    case 'reviveBoostFree':
      if (vacancy(p)) place(p, pick(waiting().filter(ch), true), true)
      buff(c, 2, 1)
      break
    case 'oneBoth':
      buff(c, 1, 1)
      break
    case 'fullDraw':
      if (payCards(h, 1, false) && !vacancy(p)) draw(p, 2)
      break
    case 'cycleBoth':
      cycle()
      buff(c, 2, 1)
      break
    default:
      throw Error('Unknown DJ operation ' + r.op)
  }
}
for (const r of djRules.values())
  if (r.op && r.event !== 'aura') djPrograms.register(r.key, (ctx) => resolveDJ(ctx, r))
