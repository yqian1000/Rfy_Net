import { thCostAvailable } from './th-effects.ts'
import { thPrints } from './th-catalog.ts'
import {
  binding,
  definition,
  eligibility,
  matches,
  templateActions,
  templateAuras,
  templatePrograms,
  type Book,
} from './effect-templates.ts'
import { ch, re, mem, lv, has, named, lines, spark, chOrRe } from './effect-selectors.ts'
import {
  directTargets,
  programs,
  continuousRules,
  active,
  blockers,
  cancels,
  triggers,
} from './va-effects.ts'
import {
  resolveAbility,
  emitActivation,
  buff,
  collectAuras,
  beginCommand,
  nextTrigger,
  finished,
  type Maybe,
  type Destination,
} from './effect-engine.ts'
import { sharedBook, djEvents, djRules, djHas, djGroup, djGrowth } from './dj-catalog.ts'
import { djPrograms, djActions, djAuras, djValid, djBlock, djSpecial, djLocked } from './dj-effects.ts'
import type { Game, Side, Piece, Emit, Action } from './game.ts'
interface Rules {
  top(g: Game, p: Side): Piece
  lose(g: Game, p: Side, reason: string): void
  shuffle(g: Game, cards: Piece[]): void
}
import { isVA, id, db } from './va-catalog.ts'
export { isVA }
function ability(c: Piece, text: string) {
  return {
    id: c.id,
    name: c.name,
    text,
    optional: /可以|てもよい|てよい|でよい|【ターン1】/.test(text.normalize('NFKC')),
  }
}
function effectLine(c: Piece, k: string) {
  if (djRules.has(k)) return djRules.get(k)!.line
  const tag = k.startsWith('s') ? '【スパーク】' : k.startsWith('a') ? '【起】' : '【自】'
  const matches = lines(c).filter((x) => x.startsWith(tag))
  if (k === 'th/revive') return '弃一张手牌，将退场的角色放回参赛区'
  if (k === '2b') return matches[1]
  if (k === 'a57w') return matches.find((x) => x.includes('【控え室】'))
  return matches[0]
}
function valid(p: Side, c: Piece, line?: string) {
  const n = line?.normalize('NFKC').match(/本領発揮Lv(\d+)/)
  return (!n || lv(p) >= +n[1]) && (!line?.includes('【Reコンボ】') || p.rebirth.length > 0)
}

// Only the cost immediately following the timing gates the whole ability.
function triggerCostAvailable(p: Side, line?: string) {
  const cost = line?.normalize('NFKC').match(/時、(?:[^。]*?なら、)?あなたは([^。]*?)ことで/)?.[1]
  if (!cost) return true
  const ready = p.energy.filter((x) => !x.rest)
  const payment = cost.match(/^(?:エネ)?(\d+)する/)
  if (payment) return ready.length >= Number(payment[1])
  if (cost.includes('パートナーから'))
    return ready.filter((x) => x.type === 'Partner').length >= (cost.includes('3枚') ? 3 : 1)
  if (cost.includes('手札から')) {
    const cards = cost.includes('【のびしろ】')
      ? p.hand.filter(djGrowth)
      : cost.includes('キャラを1枚')
        ? p.hand.filter(ch)
        : p.hand
    return cards.length >= (cost.includes('2枚') ? 2 : 1)
  }
  if (cost.includes('エネルギーから')) {
    if (cost.includes('【レスト】')) return ready.length > 0
    return p.energy.filter((x) => x.type !== 'Partner').length >= (cost.includes('2枚') ? 2 : 1)
  }
  const candidates = cost.includes('メンバーから') ? mem(p) : cost.includes('控え室から') ? p.waiting : null
  if (!candidates) return true
  const name = cost.match(/《([^》]+)》/)?.[1]
  const group = cost.match(/〔([^〕]+)〕/)?.[1]
  return (
    candidates.filter((x) => (!name || named(x, name)) && (!group || djGroup(x, group))).length >=
    (cost.includes('2枚') ? 2 : 1)
  )
}

function continuous(g: Game, p: Side, book: Book) {
  return [...collectAuras(g, p, continuousRules, id), ...templateAuras(book, g, p), ...djAuras(g, p)]
}
export function continuousKeys(g: Game, p: Side, book: Book = sharedBook) {
  return g.turn && !g.result ? continuous(g, p, book).map((x) => x.source.key) : []
}
export function refresh(g: Game, book: Book = sharedBook) {
  for (const p of g.players) {
    const c = p.entry
    if (!ch(c)) continue
    const printed = db.get(c.id) ?? book.get(c.id)?.printed
    let a = c.mask?.[1] ?? printed?.attack ?? c.attack,
      d = c.mask?.[2] ?? printed?.defense ?? c.defense
    for (const { aura } of continuous(g, p, book)) {
      a += aura.attack
      d += aura.defense
    }
    c.attack = c.fixed ?? a + (c.plus || 0) + (c.hit || 0)
    c.defense = d + (c.def || 0)
  }
}
export function extras(g: Game, p: Side, book: Book = sharedBook): Action[] {
  if (g.phase === 'attack') return p.entry?.solo && !g.count ? [{ kind: 'solo', label: '无需支援攻击' }] : []
  const out = [
    ...templateActions(book, g, p).filter((a) => g.phase === 'main' || !a.ability?.id.startsWith('TH/')),
    ...djActions(g, p),
  ]
  for (const [zone, ids] of Object.entries(active) as [keyof typeof active, string][])
    for (const c of [p[zone]].flat().filter((x): x is Piece => !!x)) {
      if (!has(c, ids)) continue
      const l = lines(c).find(
        (x) =>
          x.startsWith('【起】') &&
          (zone === 'rebirth' ||
            x.includes(
              {
                members: '【メンバー】',
                entry: '【エントリー】',
                waiting: '【控え室】',
                hand: '【手札】',
              }[zone],
            )),
      )
      if (!l || !valid(p, c, l) || (l.includes('ターン１') && c.used === g.turn)) continue
      const cost = +(l.normalize('NFKC').match(/エネ(\d+)/)?.[1] || 0)
      if (
        cost > p.energy.filter((x) => !x.rest).length ||
        (id(c) === '23' && !p.energy.some((x) => !x.rest && x.type === 'Partner')) ||
        (id(c) === '55' && !p.hand.length)
      )
        continue
      out.push({
        kind: 'skill',
        source: c.key,
        zone,
        cost,
        ability: ability(c, l),
        label:
          '发动 ' +
          c.name +
          ' · ' +
          {
            members: '成员',
            entry: '前排',
            waiting: '休息室',
            hand: '手牌',
            rebirth: 'Rebirth',
          }[zone] +
          ' #' +
          c.key,
      })
    }
  if (g.phase === 'main')
    for (const x of [...p.waiting, ...p.energy]) {
      if (!djHas(x, 'extraPlay') || x.cost > p.energy.filter((y) => !y.rest).length) continue
      for (const slot of [-1, 0, 1, 2])
        out.push({
          kind: 'play',
          card: x.key,
          slot,
          cost: x.cost,
          label:
            x.name +
            ' · ' +
            (p.energy.includes(x) ? '能量' : '休息室') +
            ' → ' +
            (slot < 0 ? '参赛区' : '成员 ' + (slot + 1)),
        })
    }
  return djLocked(g.players[1 - p.seat]) ? out.filter((a) => a.zone !== 'entry') : out
}

export function resolve(
  g: Game,
  action: Action,
  paid: Piece[],
  emit: Emit | undefined,
  api: Rules,
  book: Book = sharedBook,
) {
  const session = beginCommand(g, action, paid, emit)
  const { s, P, D, a, keys, ask, queue, frame, other, log, execute } = session

  const recompute = (state: Game) => refresh(state, book)
  const activeTH = (p: Side, c: Maybe, op: string) =>
    djEvents(c, 'aura').some((r) => r.op === op && djValid(p, r))
  function eligibleTrigger(item: (typeof queue)[number]) {
    const [owner, card, key, , original = card] = item
    const rule = definition(key),
      djRule = djRules.get(key)
    if (owner.thSilence && ch(card)) return
    if (djRule?.once && card.used === s.turn) return
    if (djRule && !djValid(owner, djRule)) return
    if (
      !djRule &&
      (lv(owner) < (rule?.level ?? 0) || !valid(owner, original, rule?.text ?? effectLine(original, key)))
    )
      return
    if (key === 'th/revive') return owner.hand.length > 0
    const line = djRule?.line ?? rule?.text ?? effectLine(original, key)
    if (djRule && !thCostAvailable(owner, card, djRule)) return false
    return triggerCostAvailable(owner, line)
  }
  function enqueue(item: (typeof queue)[number]) {
    if (eligibleTrigger(item)) queue.push(item)
  }
  function trigger(event: Parameters<typeof matches>[2], p: Side, c: Piece, ref?: Piece) {
    for (const key of matches(book, c, event)) {
      if (ref && !eligibility(book, c, key)(ref, 'reference')) continue
      enqueue([p, c, key, ref])
    }
  }
  function dj(event: string, p: Side, c: Maybe, ref?: Piece) {
    if (!c) return
    for (const r of djEvents(c, event)) {
      if (r.key.includes('/TH/')) {
        if (event === 'support' && r.group && !djGroup(ref, r.group)) continue
        if (r.op === 'namedTwo' && !named(ref, '霊夢', '魔理沙')) continue
        if (r.op === 'kaguya' && !named(ref, '輝夜')) continue
        if (r.op === 'freezeEnergy' && p.hand.length) continue
      }
      if (
        event === 'support' &&
        !r.key.includes('/TH/') &&
        r.line.includes('をサポート') &&
        (!ref || !(r.group ? djGroup(ref, r.group) : growth(p)))
      )
        continue
      if (event === 'allyLost' && (!ref || ref === c || !djGroup(ref, r.group))) continue
      if (event === 'newEntry' && r.op === 'growthEntry' && (!ref || !(djGrowth(ref) || growth(p)))) continue
      enqueue([p, c, r.key, ref])
    }
  }
  const hasSpark = (card: Piece) =>
    spark(card) || djEvents(card, 'spark').length > 0 || matches(book, card, 'spark').length > 0
  function sparkKeys(original: Piece) {
    const keys: string[] = matches(book, original, 'spark')
    keys.push(...djEvents(original, 'spark').map((x) => x.key))
    if (isVA(original) && spark(original)) keys.push('s' + id(original))
    return keys
  }
  const notified = new Set<string>()
  const noticeKey = (c: Piece, k: string) => c.key + ':' + k
  function enqueueSpark(p: Side, c: Piece, original = c, key?: string, repeat?: number) {
    const keys = key ? [key] : sparkKeys(original)
    // Snapshot extra sources once per original activation. Copies start their own batch.
    const count = 1 + p.rebirth.filter((r) => matches(book, r, 'continuous').includes('extra')).length
    const before = queue.length
    for (const key of keys)
      for (let i = 0; i < count; i++) enqueue([p, c, key, i === 0 ? (repeat ?? null) : null, original])
    if (count > 1 && queue.length > before && c.id.startsWith('TH/')) {
      for (const k of keys) notified.add(noticeKey(c, k))
      emitActivation(frame, p, c, original, effectLine(original, keys[0]))
      for (const x of p.rebirth.filter((x) => matches(book, x, 'continuous').includes('extra')))
        emitActivation(frame, p, x, x, definition('extra')?.text)
    }
  }
  const growth = (p: Side) =>
    !!binding(book, p.entry)?.growth ||
    !!(
      p.entry &&
      !p.entry.mask &&
      db
        .get(p.entry.id)
        ?.effect.split('\n')
        .some((line) => line.startsWith('【のびしろ】'))
    )
  function canBlock(p: Side, c: Piece) {
    const rule = binding(book, c)
    return (
      (djBlock(p, c) ||
        blockers.has(id(c)) ||
        !!rule?.blocker ||
        !!rule?.templates.includes('growthBlock')) &&
      (!rule?.templates.includes('growthBlock') || growth(p))
    )
  }
  function canCancel(p: Side, c: Piece, card: Piece, isCancel: boolean) {
    const rule = binding(book, c)
    if (rule?.templates.includes('growthCancel') && !growth(p)) return false
    if (p.thSilence && ch(c)) return false
    if (djHas(c, 'tax') && p.retire.length > other(p).retire.length && p.hand.length < 3) return false
    const kind = rule?.cancel ?? cancels.get(id(c))
    return kind === 'sparkOrCancel' || (!isCancel && ch(card) && kind === 'characterSpark')
  }
  let steps = 0
  const yes = (p: Side, t: string) => !!ask(p, t, ['确认'], true)
  function draw(p: Side, n = 1, effect = true) {
    while (n--) {
      p.hand.push(api.top(s, p))
      if (s.result) throw finished
      if (effect) frame('gain', { seat: p.seat })
    }
  }
  function remove(p: Side, c: Maybe) {
    if (!c) return
    if (p.entry === c) {
      p.entry = null
      p.damage = 0
    } else if (p.members.includes(c)) p.members[p.members.indexOf(c)] = null
    else
      for (const z of ['waiting', 'hand', 'deck', 'energy', 'retire', 'rebirth', 'souls'] as const) {
        const arr = p[z]
        if (arr?.includes(c)) {
          arr.splice(arr.indexOf(c), 1)
          break
        }
      }
    if (c.souls) p.waiting.push(...c.souls)
    const row = db.get(c.id) ?? thPrints.get(c.id)
    const printed = book.get(c.id)?.printed
    if (printed) Object.assign(c, printed)
    for (const k of [
      'rest',
      'thCombo',
      'thFlip',
      'thHandTurn',
      'thSupport',
      'thIgnore',
      'thBlank',
      'thNoName',
      'thRevive',
      'used',
      'plus',
      'def',
      'hit',
      'fixed',
      'solo',
      'shield',
      'freeze',
      'mask',
      'next',
      'noBlock',
      'noPA',
      'later',
      'souls',
      'blocks',
      'attacks',
      'djBanNext',
      'readyOnAttack',
    ] as const)
      delete c[k]
    if (row)
      Object.assign(c, {
        type: row.type,
        name: row.name,
        attack: row.attack,
        defense: row.defense,
        cost: row.cost,
      })
  }
  const masked = new Map<Piece, () => void>()
  let attackLoss = false
  let refilling = false
  const preannounced = new Set<Piece>()
  function boardLoss(p: Side, c: Piece, effect: boolean) {
    const old = p.members.includes(c),
      front = p.entry === c
    if (old) for (const m of mem(p)) dj('allyLost', p, m, c)
    if (effect && (old || front)) {
      for (const m of mem(p)) if (id(m) === '24' && named(c, '観鈴')) enqueue([p, m, '24', c])
      for (const m of [p.entry, ...mem(p)]) dj('boardLost', p, m, c)
      if (old) dj('memberLost', p, p.entry, c)
      if (old && source !== p) dj('enemyLoss', p, p.entry, c)
      if (old && id(p.entry) === '59') enqueue([p, p.entry!, '59', c])
      if (old && id(c) === '2' && source !== p) enqueue([p, c, '2b'])
    }
  }
  function move(
    p: Side,
    c: Maybe,
    z: Destination,
    rest = false,
    effect = true,
    revealed = false,
    deferGain = false,
  ) {
    if (!c) return
    const old = p.members.includes(c),
      front = p.entry === c,
      hand = p.hand.includes(c),
      prev = p.entry,
      atk = prev?.attack
    if (old && z === 'hand') dj('returned', p, c)
    const fromDeck = p.deck.includes(c)
    const retirement = front && z === 'retire'
    const lostRules = retirement ? djEvents(c, 'retired') : []
    const revive = retirement && c.thRevive
    if (
      z === 'rebirth' &&
      !front &&
      (p.thLock || (p === D && mem(P).some((x) => activeTH(P, x, 'limitSet') && djGroup(P.entry, '紺珠伝'))))
    )
      return
    if (hand && z === 'waiting') dj('discarded', p, c)
    if (z === 'waiting' && !preannounced.delete(c)) boardLoss(p, c, effect)
    const shown = z === 'hand' && !c.mask && (old || front || p.waiting.includes(c) || revealed)
    remove(p, c)
    if (z === 'bottom') p.deck.unshift(c)
    else if (z === 'entry') {
      if (p.entry) move(p, p.entry, 'waiting', false, false)
      p.entry = c
      masked.get(c)?.()
      masked.delete(c)
      if (ch(c)) {
        buff(c, p.next || 0)
        p.next = 0
        if (hand) c.thHandTurn = s.turn
        if (!refilling && !c.mask) dj('nonDeck', p, c)
        if (hand) dj('fromHand', p, c)
        for (const m of mem(p)) dj('newEntry', p, m, c)
        if (hand) trigger('fromHand', p, c)
        if (hand && id(c) === '13') enqueue([p, c, '13'])
        if (hand && id(c) === '67' && named(prev, '瑚太朗', 'ポチ')) enqueue([p, c, '67', atk])
        if (named(c, '栞')) for (const m of mem(p)) if (id(m) === '11') enqueue([p, m, '11'])
      }
    } else if (z === 'rebirth') {
      if (p === D && mem(P).some((m) => id(m) === '85' || djHas(m, 'oneSet')) && p.sets) p.waiting.push(c)
      else {
        p.sets = (p.sets || 0) + 1
        p.rebirth.push(c)
        dj('set', p, c)
        if (triggers.set.includes(id(c))) enqueue([p, c, id(c)])
      }
    } else {
      p[z].push(c)
      if (retirement) {
        for (const r of lostRules) enqueue([p, c, r.key])
        if (revive === 'any' || (revive === 'attack' && attackLoss)) enqueue([p, c, 'th/revive'])
      }
      if (z === 'energy')
        c.rest = rest || (chOrRe(c) && mem(other(p)).some((m) => id(m) === '83' && lv(other(p)) >= 6))
    }
    recompute(s)
    if (fromDeck && c.id.startsWith('TH/')) refreshDeck(p)
    if (effect && !refilling && z !== 'hand' && !retirement && !(front && z === 'rebirth')) frame('step')
    if (z === 'hand' && !deferGain) frame('gain', shown ? { seat: p.seat, id: c.id } : { seat: p.seat })
    return c
  }

  const placedSlots = new Set<number>()
  const departureNotices: [Side, Piece, string][] = []
  function place(
    p: Side,
    c: Maybe,
    empty = false,
    rest = false,
    slot?: number,
    fromHand = !!c && p.hand.includes(c),
  ) {
    if (!c) return
    const options = [0, 1, 2].filter((i) => !empty || !p.members[i])
    if (!options.length) return
    const i =
      slot ??
      options[
        options
          .map((j) => '成员 ' + (j + 1))
          .indexOf(
            ask(
              p,
              '放置 ' + c.name,
              options.map((j) => '成员 ' + (j + 1)),
            )!,
          )
      ]
    const front = p.entry === c,
      waiting = p.waiting.includes(c)
    remove(p, c)
    if (!ch(c)) {
      p.waiting.push(c)
      return
    }
    const position = p.seat * 3 + i
    if (placedSlots.has(position)) frame('placementPause')
    placedSlots.add(position)
    const displaced = p.members[i]
    const startLost = queue.length
    if (displaced) {
      move(p, displaced, 'waiting', false, false)
      frame('step')
    }
    const startArrive = queue.length
    p.members[i] = c
    masked.get(c)?.()
    masked.delete(c)
    c.rest = rest
    dj('member', p, c)
    dj(front ? 'frontMember' : 'otherMember', p, c)
    if (fromHand) dj('handMember', p, c)
    if (waiting) dj('waitingMember', p, c)
    if (
      (front && triggers.memberFromEntry.includes(id(c))) ||
      (!front && triggers.memberFromOther.includes(id(c))) ||
      (fromHand && triggers.memberFromHand.includes(id(c)))
    )
      enqueue([p, c, id(c)])
    recompute(s)
    if (front) frame('move', p.seat)
    else frame('step')
    for (const [, card, k] of queue.slice(startArrive)) {
      notified.add(noticeKey(card, k))
      emitActivation(frame, p, card, card, effectLine(card, k))
    }
    for (const [, card, k] of queue.slice(startLost, startArrive)) departureNotices.push([p, card, k])
    return true
  }
  let source = P
  function targets(p: Side, list: Maybe[], character = true) {
    const legal = list.filter(
      (c): c is Piece =>
        !!c &&
        !(p.entry === c && djHas(c, 'untargetable')) &&
        !(djHas(c, 'kaguyaShield') && named(p.entry, '輝夜')) &&
        (!c.shield || (!character && c.shield === 'char')),
    )
    const first = legal.filter((c) => id(c) === '90' && p.members.includes(c))
    return first.length ? first : legal
  }
  function cancel(p: Side, card: Piece, isCancel = false, text?: string): boolean {
    const effect =
      text ?? lines(card).find((l) => l.startsWith(isCancel ? '【キャンセル】' : '【スパーク】')) ?? ''
    session.context.response = (x) => ({
      native: true,
      responseText: lines(x).find((l) => l.startsWith('【キャンセル】')) ?? '【キャンセル】',
    })
    for (const player of [P, D]) {
      const x = ask(
        player,
        card.name + '正在发动' + (isCancel ? '取消' : '闪光') + '效果：' + effect + ' 是否使用取消？',
        player.hand.filter((c) => canCancel(player, c, card, isCancel)),
        true,
        player === p,
        '取消',
      )
      if (x) {
        emitActivation(
          frame,
          player,
          x,
          x,
          lines(x).find((line) => line.startsWith('【キャンセル】')),
        )
        if (djHas(x, 'tax') && player.retire.length > other(player).retire.length) {
          const origin = session.context.origin
          session.context.origin = {
            id: x.id,
            name: x.name,
            text: djEvents(x, 'aura').find((r) => r.op === 'tax')?.line ?? '额外弃牌',
            location: '手牌',
          }
          const costs = player.hand.filter((z) => z !== x)
          const first = ask(player, '额外弃牌 1/2', costs)!
          const second = ask(
            player,
            '额外弃牌 2/2',
            costs.filter((z) => z !== first),
          )!
          session.context.origin = origin
          for (const z of [first, second]) move(player, z, 'waiting', false, false)
        }
        move(player, x, 'waiting')
        dj('onCancel', player, x)
        log(player, '取消 · ' + x.name)
        trigger('cancel', player, x)
        if (id(x) === '4') enqueue([player, x, '4'])
        if (cancel(player, x, true)) return false
        frame('cancelled', {
          seat: p.seat,
          key: card.key,
          id: card.id,
          name: card.name,
        })
        return true
      }
    }
    return false
  }

  function run(
    p: Side,
    c: Piece,
    k: string,
    reference?: Piece | number | null,
    original = c,
    confirmed = false,
  ) {
    source = p
    if (k === 'th/revive') {
      if (p.retire.includes(c)) {
        session.context.origin = { id: c.id, name: c.name, text: '弃一张手牌返回参赛区', location: '退场区' }
        const x = ask(p, '弃一张手牌返回参赛区', p.hand, true)
        session.context.origin = undefined
        if (x) {
          move(p, x, 'waiting')
          move(p, c, 'entry')
        }
      }
      return
    }
    const rule = definition(k)
    const djRule = djRules.get(k)
    if (p.thSilence && ch(c)) return
    if (djRule && !djValid(p, djRule)) return
    const baseEligible = eligibility(book, original, k)
    const eligible: typeof baseEligible = (card, role) =>
      !((card.thBlank || card.thIgnore) && p.members.includes(card) && role !== 'memberCost') &&
      !(p.waiting.includes(card) && djHas(card, 'waitingShield')) &&
      baseEligible(card, role)
    if (reference && typeof reference !== 'number' && !baseEligible(reference, 'reference')) return
    if (rule && lv(p) < (rule.level ?? 0)) return
    const line = rule?.text ?? effectLine(original, k)
    if (!djRule && !valid(p, original, line)) return
    session.context.origin =
      line && !original.mask
        ? { id: original.id, name: original.name, text: line, location: sourceLocation(p, c) }
        : undefined
    resolveAbility(
      session,
      djRule ? djPrograms : rule ? templatePrograms : programs,
      {
        eligible,
        discardBoard(player, cards) {
          // Q61: use the whole pre-move board even when a listener is among the casualties.
          for (const x of cards) {
            boardLoss(player, x, true)
            preannounced.add(x)
          }
          for (const x of cards) move(player, x, 'waiting')
        },
        maskOnArrival: (x, apply) => masked.set(x, apply),
        exchangeMembers(pairs, rest) {
          // Snapshot all choices before changing a zone. No frame or queued ability
          // may expose the temporary vacancies between the two halves of the swap.
          const gains = pairs.map(({ old }) => (old.mask ? { seat: p.seat } : { seat: p.seat, id: old.id }))
          for (const { old } of pairs) move(p, old, 'hand', false, true, false, true)
          for (const { next, slot } of pairs) place(p, next, false, rest, slot)
          for (const gain of gains) frame('gain', gain)
        },
        draw,
        move,
        place,
        remove,
        targets,
        yes,
        refresh: recompute,
        top: api.top,
        hasSpark,
        enqueueSpark,
        sparkKeys,
      },
      [p, c, k, reference, original],
      {
        line,
        confirmed,
        info:
          line && rule?.event !== 'attackDelay' && !(s.directChoices && k === 's87')
            ? ability(original, line)
            : undefined,
        once: djRule ? djRule.once : rule ? rule.event === 'skill' : !!line?.includes('【ターン１】'),
        notified: notified.has(noticeKey(c, k)),
        direct: djRule ? false : rule ? rule.direct : !!s.directChoices && directTargets.has(k),
        manual: djRule ? djRule.event === 'skill' : rule ? rule.event === 'skill' : k.startsWith('a'),
        spark: djRule ? djRule.event === 'spark' : rule ? rule.event === 'spark' : k.startsWith('s'),
        modes: k === 's49' ? ['从休息室选择一名角色登场到成员区', '本回合此角色 ATK +4'] : [],
      },
      (owner, source) => cancel(owner, source, false, line),
    )
    session.context.origin = undefined
  }
  function refreshDeck(p: Side) {
    if (!p.deck.length) {
      if (!p.waiting.length) {
        api.lose(s, p, '牌库耗尽')
        throw finished
      }
      p.deck = p.waiting.splice(0)
      api.shuffle(s, p.deck)
    }
  }
  function sourceLocation(p: Side, c: Piece) {
    const slot = p.members.indexOf(c)
    if (slot >= 0) return '成员区 ' + (slot + 1) + '号'
    if (p.entry === c) return '参赛区'
    if (p.rebirth.includes(c)) return 'Rebirth 区'
    if (p.retire.includes(c)) return '退场区'
    if (p.waiting.includes(c)) return '休息室'
    if (p.hand.includes(c)) return '手牌'
    if (p.energy.includes(c)) return '能量区'
    if (p.entry?.souls?.includes(c)) return '魂'
    if (p.deck.includes(c)) return '牌库'
    return '已离场'
  }
  function resolveStandby() {
    const owner = queue.some(([p]) => p === P) ? P : D
    const items = queue.filter(([p]) => p === owner)
    const labels: string[] = []
    const rows: NonNullable<Game['pending']>['standby'] = items.map(([p, c, k, , original = c], i) => {
      const location = sourceLocation(p, c)
      const text =
        k === 'th/revive' ? '弃一张手牌返回参赛区' : (definition(k)?.text ?? effectLine(original, k) ?? k)
      labels.push(i + 1 + ' ' + c.name + ' ' + text)
      return { id: c.id, name: c.name, text, location }
    })
    // Keep activation indices stable. Optional passes follow all activation actions.
    const indices = items.map((_, i) => i)
    items.forEach(([, c, k, , original = c], i) => {
      const rule = definition(k)
      const direct = !djRules.has(k) && (rule ? rule.direct : s.directChoices && directTargets.has(k))
      if (
        k === 'th/revive' ||
        (!direct &&
          rule?.event !== 'attackDelay' &&
          !(s.directChoices && k === 's87') &&
          ability(original, rows[i].text).optional)
      ) {
        rows[i].skip = labels.length
        indices.push(i)
        labels.push('跳过 ' + labels[i])
      }
    })
    const choice = ask(
      owner,
      '待机效果',
      labels,
      false,
      false,
      '',
      null,
      false,
      undefined,
      undefined,
      true,
      undefined,
      rows,
    )!
    const index = labels.indexOf(choice)
    const item = items[indices[index]]
    queue.splice(queue.indexOf(item), 1)
    if (index < items.length) {
      const [p, c, k, ref, original] = item
      run(p, c, k, ref, original, true)
    }
  }
  function check() {
    let ordering = false
    while (!s.result) {
      if (++steps > 300 + (g.pending?.answers.length ?? 0) * 2) throw Error('效果循环超限')
      recompute(s)
      for (const p of [P, D]) refreshDeck(p)
      placedSlots.clear()
      for (const [u, x, key] of departureNotices.splice(0)) {
        notified.add(noticeKey(x, key))
        emitActivation(frame, u, x, x, effectLine(x, key))
      }
      if (queue.length) {
        if (s.standbyQueue) {
          // Earlier choices may have spent the energy or moved the required Rebirth.
          for (let i = queue.length - 1; i >= 0; i--) if (!eligibleTrigger(queue[i])) queue.splice(i, 1)
          if (queue.length) resolveStandby()
          continue
        }
        ordering ||= queue.length > 1
        run(
          ...nextTrigger(queue, P, D, ask, (c, key) => definition(key)?.text ?? effectLine(c, key), ordering),
        )
        continue
      }
      ordering = false
      const p = [P, D].find((u) => !ch(u.entry))
      if (!p) break
      if (p.entry) {
        move(p, p.entry, 'rebirth')
        frame('set')
      } else {
        frame('vacate', p.seat)
        const c = api.top(s, p)
        if (s.result) throw finished
        refilling = true
        move(p, c, 'entry')
        refilling = false
        log(p, '补位 ' + c.name)
        frame('reveal', p.seat)
        if (hasSpark(c)) enqueueSpark(p, c)
      }
    }
    for (const p of [P, D])
      if (p.retire.length >= 7) {
        api.lose(s, p, '退场达到 7 张')
        throw finished
      }
  }
  function battle() {
    s.phase = 'attack'
    for (const owner of [P, D]) if (owner.entry) trigger('battleStart', owner, owner.entry)
    dj('enemyBattle', D, D.entry)
    for (const x of [P.entry, ...mem(P)]) dj('battle', P, x)
    if (id(P.entry) === '17') enqueue([P, P.entry!, '17'])
    check()
    if (s.turn === 1) end()
  }
  function end() {
    s.phase = 'end'
    frame('phase')
    dj('ownEnd', P, P.entry)
    for (const u of [P, D]) for (const x of [u.entry, ...mem(u)]) dj('bothEnd', u, x)
    for (const x of mem(P)) dj('end', P, x)
    if (queue.length) check()
    for (let i = 0; i < 50; i++) {
      let again = false
      for (const p of [P, D]) {
        while (p.misuzu) {
          p.misuzu--
          again = true
          if (named(p.entry, '観鈴')) move(p, p.entry, 'waiting')
        }
        for (const x of [p.entry, ...mem(p)])
          if (x?.later) {
            again = true
            const later = x.later
            delete x.later
            if (later === 'return') {
              move(p, x, 'hand')
              continue
            }
            if (x.name === '黄色いバンダナ') {
              if (yes(p, '放回牌底抽牌？')) {
                move(p, x, 'bottom')
                draw(p, mem(p).some((z) => named(z, 'ポテト')) ? 3 : 2)
              } else {
                const row = db.get(x.id)!
                delete x.mask
                Object.assign(x, {
                  name: row.name,
                  cost: row.cost,
                  attack: row.attack,
                  defense: row.defense,
                })
                recompute(s)
                frame('flip', x.key)
              }
            } else move(p, x, 'waiting')
          }
      }
      check()
      if (!again) break
    }
    for (const p of [P, D]) {
      p.damage = 0
      delete p.thLock
      for (const x of mem(p))
        if (x.thFlip) {
          const row = thPrints.get(x.id)
          if (row)
            Object.assign(x, { name: row.name, cost: row.cost, attack: row.attack, defense: row.defense })
          delete x.mask
          delete x.thFlip
          frame('flip', x.key)
        }
      p.sets = 0
      p.next = 0
      p.ban = false
      for (const c of [p.entry, ...mem(p)])
        for (const k of [
          'thSupport',
          'thIgnore',
          'thBlank',
          'plus',
          'def',
          'hit',
          'noBlock',
          'noPA',
          'fixed',
          'attacks',
          'djBanNext',
          'readyOnAttack',
          'blocks',
          'next',
          'shield',
          'solo',
        ] as const)
          if (c) delete c[k]
    }
    const keep = activeTH(P, P.entry, 'keepRe') ? ask(P, '保留一张 Reバース', P.rebirth, true) : undefined
    for (const x of [...P.rebirth]) if (x !== keep) move(P, x, 'waiting', false, false)
    recompute(s)
    frame('cleanup')
    s.actor = D.seat
    s.count = 0
    s.turn++
    s.phase = 'standby'
    frame('turn')
    for (const c of [...mem(D), ...D.energy, D.entry])
      if (c && c.freeze !== s.turn && !(D.members.includes(c) && djHas(c, 'noStand'))) c.rest = false
    draw(D, 1, false)
    frame('draw')
    s.phase = 'energy'
  }
  function attack() {
    const c = P.entry,
      m = P.members[a.slot!],
      t = D.entry
    if (!c || !t) throw Error('缺少参赛角色')
    s.count = (s.count || 0) + 1
    s.fight = s.count
    if (m) s.supportKey = m.key
    c.attacks = (c.attacks || 0) + 1
    if (c.djBanNext) {
      c.noBlock = true
      delete c.djBanNext
    }
    let pa = (a.kind === 'pa' || c.next) && !t.noPA
    if (pa) c.partnerAttack = true
    delete c.next
    delete t.noPA
    if (m) {
      if (!(id(m) === '62' && lv(P) >= 3 && s.count === 1 && mem(P).length < 3)) m.rest = true
      if (m.thSupport) c.hit = (c.hit ?? 0) + 1
      if (named(c, '橙')) dj('dual', P, m, c)
      if (named(m, '紫')) dj('dual', P, c, m)
      dj('support', P, m, c)
      trigger('support', P, m, c)
      if (triggers.support.includes(id(m))) enqueue([P, m, id(m), c])
    }
    const ready = c.readyOnAttack ?? 0
    delete c.readyOnAttack
    for (let i = 0; i < ready; i++) enqueue([P, c, 'readyMember'])
    for (const x of mem(P)) dj('allyAttack', P, x, c)
    dj('attack', P, c, m ?? undefined)
    if (triggers.attack.includes(id(c))) enqueue([P, c, id(c), m])
    check()
    if (s.djPartnerAttack) {
      pa = true
      c.partnerAttack = true
      delete s.djPartnerAttack
    }
    let block
    if (
      !P.ban &&
      !djHas(t, 'flan') &&
      !(c.attacks === 1 && activeTH(P, c, 'doubleAttack')) &&
      !c.noBlock &&
      !(id(c) === 'T10' && P.rebirth.length && P.waiting.length >= 5 && c.attacks === 1)
    ) {
      const grant =
        djEvents(t, 'aura').find((r) => r.op === 'specialBlock' && djValid(D, r))?.line ??
        lines(t).find((l) => l.startsWith('【永】') && l.includes('手札のキャラでブロック'))
      session.context.response = (z) => ({
        native: canBlock(D, z),
        responseText:
          djEvents(z, 'block')[0]?.line ??
          lines(z).find((l) => l.startsWith('【ブロッカー】')) ??
          '【ブロッカー】',
        grantedBy:
          grant &&
          (djSpecial(D, z) || (ch(z) && id(t) === '47' && D.waiting.length >= 5 && (t.blocks || 0) < 2))
            ? { id: t.id, name: t.name, text: grant, location: '参赛区' }
            : undefined,
      })
      block = ask(
        D,
        t.name +
          ' (DEF ' +
          Math.max(0, t.defense - D.damage) +
          ') VS ' +
          c.name +
          ' (ATK ' +
          (pa ? 'P' : c.attack) +
          ') 是否使用阻挡？',
        D.hand.filter(
          (z) =>
            !(D.thSilence && ch(z)) &&
            (canBlock(D, z) ||
              djSpecial(D, z) ||
              (ch(z) && id(t) === '47' && D.waiting.length >= 5 && (t.blocks || 0) < 2)),
        ),
        true,
        false,
        '阻挡',
      )
      if (block) {
        emitActivation(
          frame,
          D,
          block,
          block,
          djEvents(block, 'block')[0]?.line ??
            lines(block).find((line) => line.startsWith('【ブロッカー】')) ??
            '【ブロッカー】',
        )
        if (!canBlock(D, block)) t.blocks = (t.blocks || 0) + 1
        move(D, block, 'waiting')
        dj('onBlock', D, block, t)
        trigger('block', D, block, t)
        if (id(block) === '16') enqueue([D, block, '16'])
        check()
      }
    }
    delete c.noBlock
    if (block && activeTH(P, c, 'pierce')) D.damage += Math.max(0, c.attack - 2)
    if (!block) D.damage += Math.max(0, c.attack)
    log(P, (pa ? '伙伴攻击' : '攻击') + (block ? ' · 阻挡' : ' · ' + c.attack))
    if (m) frame(block ? 'blocked' : pa ? 'pa' : 'attack', block ? { slot: a.slot, pa } : a.slot)
    if (pa || D.damage >= t.defense) {
      const lossRules = [...djEvents(t, 'attackLost'), ...(pa ? djEvents(t, 'paLost') : [])]
      attackLoss = true
      move(D, t, 'retire')
      attackLoss = false
      for (const r of lossRules) enqueue([D, t, r.key])
      frame('retire')
      dj('defeat', P, c, t)
      if (triggers.retireOpponent.includes(id(c))) enqueue([P, c, id(c)])
      check()
    }
    delete D.thSilence
    delete t.thNoName
    delete c.partnerAttack
    delete c.hit
    delete s.fight
    delete s.supportKey
    if (P.entry === c) dj('attackEnd', P, c)
    if (queue.length) check()
  }
  execute(() => {
    for (const x of P.energy) if (keys.includes(x.key)) x.rest = true
    const card = [...P.hand, ...P.energy, ...P.waiting].find((z) => z.key === a.card)
    switch (a.kind) {
      case 'charge':
        for (const key of [a.partner, a.card])
          move(
            P,
            P.hand.find((z) => z.key === key),
            'energy',
          )
        s.phase = 'main'
        for (const m of mem(P)) dj('main', P, m)
        for (const m of mem(P)) if (triggers.mainStart.includes(id(m))) enqueue([P, m, id(m)])
        break
      case 'play':
        if (a.slot! < 0) move(P, card, 'entry')
        else place(P, card, false, false, a.slot)
        break
      case 'move':
        place(P, P.entry, true, false, a.slot)
        break
      case 'set':
        move(P, card, 'rebirth')
        draw(P, 1, false)
        break
      case 'skill': {
        s.lastSkillTurn = s.turn
        const c = a.zone && [P[a.zone]].flat().find((z) => z?.key === a.source)
        if (!c) throw Error('找不到发动来源')
        const skill = matches(book, c, 'skill').find((key) => definition(key)?.text === a.ability?.text)
        const djSkill = djEvents(c, 'skill').find((r) => r.line === a.ability?.text)
        if (djSkill) run(P, c, djSkill.key)
        else if (skill) run(P, c, skill)
        else run(P, c, 'a' + id(c) + (id(c) === '57' && a.zone === 'waiting' ? 'w' : ''))
        break
      }
      case 'battle':
        battle()
        break
      case 'end':
        end()
        break
      default:
        attack()
    }
    check()
    if (s.force) {
      delete s.force
      battle()
    }
  }, recompute)
}
