import type { Game } from '../client/public/board.ts'
import { practice } from '../client/public/practice.ts'
import images from '../client/public/card-images.ts'
const capture = (label: string) =>
  (window as Window & { captureMatch?: (label: string) => Promise<void> }).captureMatch?.(label)
const page = document.querySelector<HTMLElement>('.practice')!
const api = (data: unknown) =>
  fetch(location.pathname + '/api', {
    method: 'POST',
    body: JSON.stringify(data),
  }).then((r) => r.json())
const report = (result: string) => {
  document.title = result
  return api({ result, width: innerWidth, height: innerHeight })
}
window.onerror = (message) => report(String(message))
window.onunhandledrejection = (e) => report(String(e.reason))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function click(selector: string) {
  for (let i = 0; i < 60; i++) {
    const el = page.querySelector<HTMLButtonElement>(selector)
    if (el && !el.disabled) {
      el.scrollIntoView({ block: 'nearest' })
      await wait(80)
      const rect = el.getBoundingClientRect()
      if (!el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)))
        throw Error('Covered ' + selector + ' ' + JSON.stringify(rect))
      el.click()
      await wait(120)
      return
    }
    await wait(40)
  }
  throw Error('Missing ' + selector + ' ' + page.innerText.slice(0, 200))
}
try {
  const state = await api({})
  let dispose: (() => void) | undefined,
    generation = 0
  const mount = async (
    saved: Game,
    request: (data: { index?: number; loopCount?: number }) => Game | Promise<Game>,
  ) => {
    const token = ++generation
    dispose?.()
    page.replaceChildren()
    dispose = await practice(
      page,
      {
        request,
        active: () => token === generation,
        art: (id) =>
          id === 'test-rebirth'
            ? '<img alt="Rebirth">'
            : `<img src="${images[id] || '/back-sky-reference.png'}" alt="">`,
        esc: (value) => String(value ?? ''),
        tip: (message: string) => report(message),
      },
      { saved },
    )
  }
  await mount(state, api)
  if (!state.va) throw Error('VA disabled')
  const divider = page.querySelector<HTMLElement>('.turnDivider')!
  const bar = divider.getBoundingClientRect()
  if (
    !divider.textContent.includes('第 2 回合') ||
    !divider.textContent.includes('主阶段') ||
    bar.top < page.querySelector<HTMLElement>('.mat.away')!.getBoundingClientRect().bottom - 1 ||
    bar.bottom > page.querySelector<HTMLElement>('.mat.mine')!.getBoundingClientRect().top + 1 ||
    divider.scrollWidth > divider.clientWidth
  )
    throw Error('Invalid turn divider')
  if (!state.version) {
    function panelPosition(button: boolean) {
      const mine = page.querySelector<HTMLElement>('.mine .seatLabel')!
      const away = page.querySelector<HTMLElement>('.away .seatLabel')!
      const label = mine.querySelector<HTMLElement>('.talent')!
      if (
        !!mine.querySelector('.advance') !== button ||
        mine.offsetWidth !== away.offsetWidth ||
        mine.offsetHeight !== away.offsetHeight ||
        getComputedStyle(label).textAlign !== 'left' ||
        label.scrollWidth > label.clientWidth
      )
        throw Error(
          'Invalid talent panel ' +
            [
              mine.offsetWidth,
              away.offsetWidth,
              mine.offsetHeight,
              away.offsetHeight,
              label.scrollWidth,
              label.clientWidth,
              getComputedStyle(label).textAlign,
              button,
              !!mine.querySelector('.advance'),
            ],
        )
      return [label.offsetLeft, label.offsetTop, mine.offsetWidth, mine.offsetHeight].join(',')
    }
    const position = panelPosition(true)
    await click('.mine .entry .face')
    await capture('card-menu')
    await click('.cardMenu [data-view]')
    await capture('card-detail')
    await click('.cardInfo .dialogClose')
    await click('.mine .entry .face')
    await click('.cardMenu [data-action]')
    await capture('ability')
    await click('.pileBox[open] [data-activate]')
    await capture('payment')
    if (panelPosition(false) !== position) throw Error('Talent moved during payment')
    await click('[data-cancel]')
    if (panelPosition(true) !== position) throw Error('Talent moved after cancel')
    await click('.mine .entry .face')
    await click('.cardMenu [data-action]')
    await click('.pileBox[open] [data-activate]')
    await click('[data-confirm]')
    for (let i = 0; i < 120 && page.querySelector('.duel[aria-busy="true"]'); i++) await wait(50)
    const saved = await api({})
    if (!saved.prompt || saved.version !== 1) throw Error('No pending exchange')
    location.reload()
  } else {
    if (!state.prompt || state.version !== 1) throw Error('Invalid resume')
    await click('.pileBox[open] [data-pick]')
    await click('[data-pickconfirm]')
    for (let i = 0; i < 120 && page.querySelector('.duel[aria-busy="true"]'); i++) await wait(50)
    if (
      page.querySelector('.duel[aria-busy="true"],.movingCard,.vaBurst') ||
      !page.querySelector(`.own [data-inspect="${state.players[0].entry.key}"]`)
    )
      throw Error('Hand animation did not settle')
    const final = await api({})
    if (final.prompt || final.version !== 2 || final.players[0].entry.key === state.players[0].entry.key)
      throw Error('Exchange failed')
    if (location.protocol !== 'file:') {
      const loadTurn = async (start: Game, end?: Game, index?: number) => {
        await mount(start, (data) => {
          if (data.index !== index) throw Error('Wrong turn action')
          return end!
        })
      }
      const [energy, empty, bonus] = await api({ turnTest: 'energy' })
      const pickedPartner = () => page.querySelector<HTMLElement>('.own .picked')?.dataset.card
      await loadTurn(bonus)
      await capture('bonus')
      if (
        pickedPartner() !== String(bonus.players[0].hand[0].key) ||
        !page.querySelector('.bonusPrompt [data-action="0"]')
      )
        throw Error('Missing bonus selection')
      await click('.own .picked')
      if (pickedPartner() || page.querySelector('.bonusPrompt button'))
        throw Error('Bonus selection did not clear')
      await loadTurn(energy)
      const [first, second] = energy.players[0].hand
      if (pickedPartner() !== String(first.key)) throw Error('Missing default partner')
      await click('.own .picked')
      if (pickedPartner() || !page.querySelector('.advance')) throw Error('Partner reselected after cancel')
      await click(`.own [data-card="${second.key}"]`)
      if (pickedPartner() !== String(second.key)) throw Error('Cannot switch partner')
      await loadTurn(empty)
      if (pickedPartner()) throw Error('Unexpected default charge')
      for (const turnTest of ['move', 'paidMove', 'attack']) {
        const [start, end, index] = await api({ turnTest })
        const move = turnTest !== 'attack'
        if (turnTest === 'paidMove')
          end.frames = end.frames.filter((f: { kind: string }) => !['move', 'vacate'].includes(f.kind))
        await loadTurn(start, end, index)
        if (move) {
          await click('.mine .entry .face')
          await click('[data-move]')
          if (turnTest === 'move') await capture('placement')
          await click(`.mine .member[data-target="${index}"]`)
          if (turnTest === 'paidMove') await click('[data-confirm]')
        } else {
          await click('.mine .entry .face')
          await click('[data-attack]')
          await click('[data-abort]')
          await click('.mine .entry .face')
          await click('[data-attack]')
          await click(`.cardMenu [data-action="${index}"]`)
        }
        let moving = false,
          banner = false,
          revealed = false,
          hit = false,
          rotated = false
        for (let i = 0; i < 420 && page.querySelector('.duel[aria-busy="true"]'); i++) {
          const burst = page.querySelector('.vaBurst')
          if (burst && getComputedStyle(burst).rotate === '180deg') rotated = true
          if (move) {
            const card = page.querySelector<HTMLElement>(
              `.mine .member [data-inspect="${start.players[0].entry.key}"]`,
            )
            if (card?.style.visibility === 'hidden') moving = true
            if (page.querySelector('.announcement')) {
              if (
                !moving ||
                !card ||
                card.style.visibility === 'hidden' ||
                page.querySelector('.mine .entry .face')
              )
                throw Error('Early entry banner')
              if (!banner && turnTest === 'move') await capture('phase-banner')
              banner = true
            }
            if (banner && page.querySelector('.mine .entry .face')) revealed = true
          } else if (
            page.querySelector('.damageNumber') &&
            page.querySelector('.away .entry .def')?.getAnimations().length
          )
            hit = true
          await wait(25)
        }
        if (move ? !revealed : !hit || !rotated)
          throw Error('Missing animation overlap, orientation or order: ' + turnTest)
      }
      const [pending, resolved] = await api({ fieldTest: true })
      const power = structuredClone(pending)
      const partner = { ...power.players[0].hand[0], type: 'Partner', rest: false }
      power.players[0].energy = [partner, { covered: true, rest: true }]
      power.actions = [
        { ...partner, zone: 'energy' },
        { zone: 'energy', hidden: true, energySide: 0, energySlot: 0, rest: true },
      ].map((candidate) => ({ kind: 'answer', candidate, origin: partner, batch: 2, exact: true }))
      await mount(power, () => {
        throw Error('early energy submit')
      })
      const source = page.querySelector('.choiceSource')!
      if (
        Math.abs(
          source.children[0].getBoundingClientRect().top - source.children[1].getBoundingClientRect().top,
        ) > 1
      )
        throw Error('Effect description is not top aligned')
      const labels = page.querySelector('.targetCards')?.textContent
      if (!labels?.includes('竖置') || !labels.includes('盖放 · 横置')) throw Error('energy state')
      await click('[data-minimize]')
      await click('.mine [data-energy-target="0"]')
      await click('.mine [data-energy-target="1"]')
      await click('[data-expand]')
      if (page.querySelectorAll('[data-pick][aria-pressed=true]').length !== 2)
        throw Error('energy selection')
      await capture('energy-targets')
      const portrait = structuredClone(pending)
      const re = { ...portrait.players[0].hand[0], id: 'test-rebirth', type: 'Rebirth' }
      portrait.players[0].hand[0] = re
      portrait.players[0].waiting.push(re)
      portrait.players[1].rebirth.push(re)
      portrait.actions[0].candidate = { ...re, zone: 'hand' }
      await mount(portrait, () => resolved)
      function checkPortrait(selector: string) {
        const img = page.querySelector(selector + ' img[alt=Rebirth]')?.getBoundingClientRect()
        if (!img || img.height <= img.width || !img.width) throw Error('Rebirth orientation: ' + selector)
      }
      checkPortrait('.own')
      checkPortrait('.targetCards')
      await click('[data-minimize]')
      for (const area of ['.mine .discard', '.away .rebirth']) {
        await click(area)
        checkPortrait('.pileBox')
        await click('[data-closepile]')
      }
      for (const a of pending.actions) if (a.candidate) delete a.candidate.zone
      let panelBounds = ''
      for (const count of [1, 5, 8]) {
        const sample = structuredClone(pending)
        sample.actions = Array.from({ length: count }, (_, i) => pending.actions[i % 2])
        if (count === 8) sample.prompt = '请选择效果对象'.repeat(10)
        await mount(sample, () => resolved)
        const panel = page.querySelector('.pileBox[open]')!
        const bounds = JSON.stringify(panel.getBoundingClientRect())
        const footer = panel.querySelector('.abilityButtons')!.getBoundingClientRect()
        if (footer.bottom > panel.getBoundingClientRect().bottom) throw Error('Target footer clipped')
        if (panelBounds && bounds !== panelBounds) throw Error('Target panel shifted')
        panelBounds = bounds
        const row = panel.querySelector('.targetCards')!.getBoundingClientRect()
        for (const face of [...panel.querySelectorAll('[data-pick]')].slice(0, 5)) {
          const rect = face.getBoundingClientRect()
          if (rect.right > row.right + 1 || rect.bottom > row.bottom + 1)
            throw Error('Five cards do not fit ' + JSON.stringify({ rect, row }))
        }
        await capture('targets-' + count)
      }
      let picked: number | null | undefined = null
      await mount(pending, (data) => {
        picked = data.index
        return resolved
      })
      if (page.querySelectorAll('.targetCards button.face').length !== 2) throw Error('Missing field choices')
      if (!page.querySelector('.targetCards .pickLocation')?.textContent?.includes('成员区'))
        throw Error('Missing member tag')
      const layout = () =>
        ['.mat.away', '.mat.mine', '.controls', '.grip.own']
          .map((selector) => {
            const { top, height } = page.querySelector(selector)!.getBoundingClientRect()
            return [top, height]
          })
          .flat()
          .join(',')
      const baseline = layout()
      await capture('field-targets')
      await click('[data-minimize]')
      if (layout() !== baseline) throw Error('Board shifted when minimizing targets')
      for (const zone of ['.mine .discard', '.away .power', '.mine .retire', '.away .rebirth']) {
        await click(zone)
        await capture(zone.slice(zone.lastIndexOf('.') + 1) + '-area')
        if (
          !page.querySelector('.pileBox[open] [data-closepile]') ||
          page.querySelector('.pileBox [data-minimize]')
        )
          throw Error('Invalid area viewer')
        await click('[data-closepile]')
      }
      await click('.away .effectTarget[data-target="1"]')
      await capture('minimized-targets')
      if (picked !== null || !page.querySelector('.targetBar .primary'))
        throw Error('Choice submitted too early')
      if (layout() !== baseline) throw Error('Board shifted after selecting a target')
      await click('[data-expand]')
      if (layout() !== baseline) throw Error('Board shifted when expanding targets')
      await click('[data-minimize]')
      await click('.targetBar .primary')
      for (let i = 0; i < 180 && page.querySelector('.duel[aria-busy=true]'); i++) await wait(40)
      if (picked !== 1 || page.querySelector('.targetBar')) throw Error('Field selection failed')
      const [optional, skipped] = await api({ fieldTest: 'optional' })
      let skippedIndex: number | undefined
      await mount(optional, (data) => {
        skippedIndex = data.index
        return skipped
      })
      if (!page.querySelector('.targetCards') || page.querySelector('.abilityBody'))
        throw Error('Redundant activation prompt')
      await click('[data-minimize]')
      await click('.targetBar [data-action="1"]')
      if (skippedIndex !== 1) throw Error('Optional target did not skip')
      for (const responseTest of ['block', 'cancel']) {
        const { pending, result } = await api({ responseTest })
        if (responseTest === 'block') {
          const grant = structuredClone(pending)
          grant.actions[0].candidate.grantedBy = {
            id: 'test',
            name: '手牌阻挡',
            text: '使用手牌',
            location: '参赛区',
          }
          await mount(grant, () => {
            throw Error('Premature response')
          })
          await click('[data-grant]')
          await click('[data-pick]')
          await click('[data-minimize]')
          await click('.own .effectTarget')
          await click('[data-expand]')
          await click('[data-pickcancel]')
          if (!page.querySelector('[data-grant]')) throw Error('Response list not restored')
        }
        await mount(pending, () => result)
        await capture(responseTest)
        if (page.querySelector('.standbyArt span:last-child')?.textContent !== '手牌')
          throw Error('Missing hand tag')
        await click('[data-minimize]')
        await click('[data-expand]')
        await click('.pileBox[open] .standbyRow button[data-action="0"]')
        if (responseTest === 'block') {
          if (!page.querySelector('.duel[aria-busy="true"]')) throw Error('Expected opponent playback')
          for (const [selector, card] of [
            ['.away .entry .face', pending.players[1].entry],
            ['.own .face:not([style*="hidden"])', pending.players[0].hand[1]],
            ['.mine [data-cover]', pending.players[0].energy[0]],
            ['.away .reRow .face', pending.players[1].rebirth[0]],
          ] as const) {
            const el = page.querySelector<HTMLButtonElement>(selector)
            if (!el) throw Error('Missing ' + selector)
            el.dispatchEvent(
              new PointerEvent('pointerover', {
                pointerType: 'mouse',
                bubbles: true,
              }),
            )
            if (
              !result.details[card.id] ||
              !page.querySelector('.reader .reading small')?.textContent.includes(card.id) ||
              page.querySelector('.reader .reading p')?.textContent !==
                (result.details[card.id].effect || '无效果文本').replaceAll('\r\n', '\n')
            )
              throw Error('Hover failed ' + selector)
          }
        }
        let glow = false,
          feedback = false
        for (let i = 0; i < 320 && page.querySelector('.duel[aria-busy="true"]'); i++) {
          const shield = page.querySelector('.blockShield svg')?.getBoundingClientRect()
          if (shield) {
            const card = page.querySelector('.mine .entry .face')!.getBoundingClientRect()
            if (Math.abs(shield.width - card.width) > 1 || Math.abs(shield.height - shield.width) > 1)
              throw Error('Shield must be square and match card width')
          }
          glow ||= !!page.querySelector('.handGlow')
          feedback ||=
            responseTest === 'block'
              ? !!page.querySelector('.blockShield')
              : getComputedStyle(page.querySelector<HTMLElement>('.away .entry .face')!).filter.includes(
                  'grayscale',
                )
          if (page.querySelector('.damageNumber')) throw Error('Blocked damage shown')
          await wait(40)
        }
        if (!glow || !feedback || page.querySelector('.duel[aria-busy="true"]'))
          throw Error(
            'Missing feedback ' +
              [
                responseTest,
                glow,
                feedback,
                !!page.querySelector('.duel[aria-busy=true]'),
                result.frames.map(
                  (f: { kind: string; target?: { zone: string } }) => f.kind + ':' + f.target?.zone,
                ),
              ],
          )
      }
    }
    const declaration = {
      ...state,
      frames: [],
      actor: 0,
      prompt: '宣言数字（1～9）',
      actions: Array.from({ length: 9 }, (_, index) => ({ kind: 'answer', index, label: String(index + 1) })),
    }
    const sourceCard = state.players[0].entry!
    await mount(
      {
        ...declaration,
        prompt: '选择待机效果',
        actions: [
          {
            kind: 'answer',
            standby: {
              id: sourceCard.id,
              name: sourceCard.name,
              text: '选择一张手牌，与参赛区角色交换。',
              location: '参赛区',
              skip: 1,
            },
          },
          { kind: 'answer' },
        ],
      },
      () => state,
    )
    await capture('standby')
    const singleBounds = page.querySelector('.pileBox[open]')!.getBoundingClientRect()
    let activated: number | undefined
    await mount(
      {
        ...declaration,
        prompt: '选择待机效果',
        actions: Array.from({ length: 5 }, (_, index) => ({
          kind: 'answer',
          standby: {
            id: sourceCard.id,
            name: sourceCard.name,
            text: index === 0 ? state.details[sourceCard.id].effect.repeat(4) : '选择一张手牌，与参赛区角色交换。',
            location: '参赛区',
          },
        })),
      },
      ({ index }) => {
        activated = index
        return state
      },
    )
    const panel = page.querySelector('.pileBox[open]')!
    if (JSON.stringify(singleBounds) !== JSON.stringify(panel.getBoundingClientRect()))
      throw Error('Standby panel shifted')
    const rows = panel.querySelectorAll('.standbyRow')
    if (rows.length !== 5 || panel.querySelectorAll('.standbyButtons button').length !== 5)
      throw Error('Expected five independently actionable effects')
    const art = rows[0].querySelector('.standbyArt img')!
    const copy = rows[0].querySelector<HTMLElement>('.standbyArt + div')!
    const before = art.getBoundingClientRect()
    copy.scrollTop = 40
    if (!copy.scrollTop || before.right > copy.getBoundingClientRect().left ||
        before.top !== art.getBoundingClientRect().top || Math.abs(before.top - copy.getBoundingClientRect().top) > 1)
      throw Error('Standby text should scroll beside fixed art')
    copy.scrollTop = 0
    await capture('standby-five')
    await click('.standbyRow:last-child [data-action="4"]')
    if (activated !== 4) throw Error('Incorrect standby action')

    await mount(
      {
        ...declaration,
        prompt: '选择先结算的能力',
        actions: [
          { kind: 'answer', label: '参赛区 · 交换手牌' },
          { kind: 'answer', label: '成员区 · 抽一张牌' },
        ],
      },
      () => state,
    )
    await capture('effect-order')
    let sent: number | undefined
    await mount(declaration, async ({ index }) => {
      sent = index
      return state
    })
    const input = page.querySelector<HTMLInputElement>('.pileBox[open] input[inputmode=numeric]')!
    await capture('declaration')
    if (!input) throw Error('Missing TH declaration input')
    input.value = '0'
    if (input.checkValidity()) throw Error('Invalid declaration accepted')
    input.value = '7'
    await click('.pileBox[open] button[type=submit]')
    if (sent !== 6) throw Error('Incorrect TH declaration ' + sent)
    let repeat: number | undefined
    await mount(
      {
        ...declaration,
        prompt: '同意 5 次或指定提前中断次数',
        actions: [{ kind: 'answer', index: 0, label: '循环次数', loopMax: 5 }],
      },
      async (data) => {
        repeat = data.loopCount
        return state
      },
    )
    const count = page.querySelector<HTMLInputElement>('.pileBox[open] input[aria-label=循环次数]')!
    await capture('loop-count')
    if (count.value !== '5') throw Error('Missing proposed count')
    count.value = '6'
    if (count.checkValidity()) throw Error('Invalid loop count accepted')
    count.value = '2'
    await click('.pileBox[open] button[type=submit]')
    if (repeat !== 2) throw Error('Incorrect interruption count')
    await report('PASS')
  }
} catch (e) {
  await report(String(e))
}
