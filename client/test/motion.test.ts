import type { Frame } from '../public/board.ts'
import test from 'node:test'
import assert from 'node:assert/strict'

test('effect frames roll same-entry values, accounting for damage', async (t) => {
  globalThis.matchMedia = () => ({ matches: false }) as MediaQueryList
  const { playFrames } = await import('../public/motion.ts')
  let time = 0
  t.mock.method(performance, 'now', () => time)
  globalThis.requestAnimationFrame = (fn) => {
    time += 62
    fn(time)
    return time
  }
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'matchMedia')
    Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
  })
  function badge(end: number) {
    const values: number[] = []
    return {
      values,
      get textContent() {
        return end
      },
      set textContent(n) {
        values.push(Number(n))
      },
      animate: () => ({ finished: Promise.resolve(), cancel() {} }),
    }
  }
  const atk = badge(7),
    def = badge(2),
    cost = badge(1)
  const face = {
    querySelector: (key: '.atk' | '.def' | '.cost') => ({ '.atk': atk, '.def': def, '.cost': cost })[key],
  }
  const page = { querySelector: () => ({ querySelectorAll: () => [], querySelector: () => face }) }
  const state = (attack: number, defense: number, cost: number): Frame =>
    ({ kind: 'step', players: [{ entry: { key: 7, attack, defense, cost }, damage: 2 }] }) as Frame
  await playFrames(
    page as unknown as HTMLElement,
    state(3, 10, 4),
    [state(7, 4, 1)],
    {},
    () => {},
    () => true,
    () => '',
  )
  for (const [node, start, end] of [
    [atk, 3, 7],
    [def, 8, 2],
    [cost, 4, 1],
  ] as const) {
    assert.equal(node.values[0], start)
    assert.ok(new Set(node.values).size > 2)
    assert.equal(node.values.at(-1), end)
  }
})
test('phase follows the action and the reveal banner occupies the empty entry gap', async (t) => {
  globalThis.matchMedia = () => ({ matches: false }) as MediaQueryList
  const { playFrames } = await import('../public/motion.ts')
  const order: (string | (number | undefined)[])[] = []
  t.mock.method(globalThis, 'setTimeout', (fn: () => void) => fn())
  globalThis.document = {
    createElement: () => ({
      animate: () => ({ finished: Promise.resolve(), cancel() {} }),
      remove() {
        order.push('hide')
      },
    }),
  } as unknown as Document
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'matchMedia')
  })
  const board = {
    querySelector: (_selector: string): unknown => null,
    querySelectorAll: () => [],
    append(el: HTMLElement) {
      order.push(el.textContent)
    },
  }
  const state = (kind: string, phase: string, key?: number): Frame =>
    ({ kind, phase, actor: 0, target: 0, turn: 2, players: [{ entry: key ? { key } : null }] }) as Frame
  await playFrames(
    { querySelector: () => board } as unknown as HTMLElement,
    state('start', 'energy', 1),
    [state('step', 'main', 1), state('vacate', 'main'), state('reveal', 'main', 2)],
    { main: '主要阶段' },
    (frame) => order.push(frame.kind),
    () => true,
    () => '',
  )
  assert.deepEqual(
    [...order],
    ['step', '我方回合 · 主要阶段', 'hide', 'vacate', '我方 · Entry 翻牌', 'hide', 'reveal'],
  )
  order.length = 0
  const combined = state('reveal', 'main', 2)
  combined.players[0].members = [null, { key: 1 } as import('../public/board.ts').Card, null]
  await playFrames(
    { querySelector: () => board } as unknown as HTMLElement,
    state('start', 'main', 1),
    [combined],
    {},
    (frame) => {
      const p = frame.players[0]
      order.push([p.members[1]!.key, p.entry?.key])
    },
    () => true,
    () => '',
  )
  assert.deepEqual([...order], [[1, undefined], '我方 · Entry 翻牌', 'hide', [1, 2]])
  order.length = 0
  board.querySelector = (selector) =>
    selector === '.turnText'
      ? {
          animate: (frames: Keyframe[]) => ({
            finished: Promise.resolve().then(() => order.push('opacity ' + frames[1].opacity)),
            cancel() {},
          }),
        }
      : null
  await playFrames(
    { querySelector: () => board } as unknown as HTMLElement,
    state('cleanup', 'end', 2),
    [{ ...state('turn', 'standby', 2), turn: 3, actor: 1 }],
    { standby: '待机阶段' },
    (frame) => order.push(frame.kind),
    () => true,
    () => '',
  )
  assert.deepEqual(
    [...order],
    ['opacity 0', 'turn', 'opacity 1', '对手的回合', 'hide', '对手回合 · 待机阶段', 'hide'],
  )
})
