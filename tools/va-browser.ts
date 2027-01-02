// Isolated browser regression. Only a local test match is exposed.
import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { randomUUID } from 'node:crypto'
import { createGame, act, view, choices } from '../server/src/game.ts'
import type { Game, Piece } from '../server/src/game.ts'
import type { Print } from '../server/src/va-catalog.ts'
import { stripTypeScriptTypes } from 'node:module'
import images from '../client/public/card-images.ts'
const rows: Print[] = JSON.parse(
  readFileSync(new URL('../server/data/va/cards.json', import.meta.url), 'utf8'),
)
const card = (r: Print | undefined) => {
  if (!r) throw Error('missing fixture card')
  return { ...r, id: r.cardNumber }
}
const deck = [
  ...Array(50).fill(card(rows.find((c) => c.type === 'Character' && c.cost <= 2))),
  ...rows
    .filter((c) => c.type === 'Partner')
    .slice(0, 3)
    .map(card),
]
function fixture() {
  const g = createGame([deck, deck], 123)
  g.phase = 'main'
  g.turn = 2
  for (const p of g.players) {
    p.entry = p.deck.pop()!
    p.hand.push(...p.deck.splice(-2))
    p.energy = p.deck.splice(-5)
  }
  const entry = g.players[0].entry!
  const row = rows.find((c) => c.entityNumber === 'KGND/001B-037')!
  Object.assign(entry, {
    id: row.cardNumber,
    name: row.name,
    cost: row.cost,
    attack: row.attack,
    defense: row.defense,
  })
  return g
}
const token = randomUUID()
const files = [
  'practice.ts',
  'board.ts',
  'drag.ts',
  'motion.ts',
  'style.css',
  'arena.css',
  'theme.css',
  'card-images.ts',
]
const assetPaths = new Set([
  ...Object.values(images),
  '/back-sky-reference.png',
  '/back-rose.png',
  '/bg_circle_sp.png',
  '/bg_bar_sp.png',
  '/playmat.svg',
])
const screenshotDir = process.env.RFY_MATCH_SHOTS
import { connect } from './room-client.ts'
import { matchMaker } from '@colyseus/core'
process.env.NODE_ENV = 'test'
process.env.RFY_TEST_DB = ':memory:'
const { advance } = await import('../server/src/match.ts')
const { attachRooms } = await import('../server/src/rooms.ts')
const { db, login, current } = await import('../server/src/store.ts')
const { beginMatch } = await import('../server/src/archive.ts')
const session = login('local', 'fixture', '测试玩家', '')!
const uid = current(session)!.uid
async function seed(game: Game) {
  const code = randomUUID()
  game.id = code
  if (game.pending) game.pending.base.id = code
  const room = {
    code,
    mode: 'duel',
    phase: 'playing',
    private: true,
    name: 'VA',
    seats: [
      { uid, name: '测试玩家' },
      { uid: -1, name: '对手' },
    ],
    game,
  }
  db.prepare('INSERT INTO rooms VALUES(?,?,?,?)').run(code, 'playing', JSON.stringify(room), Date.now())
  beginMatch(game, uid, -1, code)
  const peer = await connect(() => matchMaker.joinOrCreate('battle', { code, session }), origin, code)
  return {
    peer,
    action: async (index: number, payment?: number[]) => {
      const { game: result } = await peer.send('act', {
        action: { id: code, index, payment, version: peer.state.game.version },
      })
      return result
    },
  }
}
async function execute(g: Game, index: number) {
  const { peer, action } = await seed(g)
  try {
    return await action(index)
  } finally {
    await peer.room.leave()
  }
}
let main: Awaited<ReturnType<typeof seed>> | null = null,
  done: (error?: unknown) => void
const server = createServer(async (req, res) => {
  try {
    const name = req.url!.slice(1)
    if (assetPaths.has('/' + name)) {
      res.setHeader('Content-Type', name.endsWith('.svg') ? 'image/svg+xml' : 'image/png')
      return res.end(readFileSync(new URL('../client/public/' + name, import.meta.url)))
    }
    if (files.includes(name)) {
      res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript')
      const source = readFileSync(new URL('../client/public/' + name, import.meta.url), 'utf8')
      return res.end(name.endsWith('.ts') ? stripTypeScriptTypes(source) : source)
    }
    if (name === token) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      return res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1">
 <link rel=stylesheet href="/style.css"><link rel=stylesheet href="/arena.css"><link rel=stylesheet href="/theme.css">
 <body class=signed><div id=arena><div class=practice></div></div><script type=module src="/${token}/test.js"></script>`)
    }
    if (name === token + '/test.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(
        stripTypeScriptTypes(
          readFileSync(new URL('./va-steps.ts', import.meta.url), 'utf8').replace(
            /\.\.\/client\/public\/(practice|card-images)\.ts/g,
            '/$1.ts',
          ),
        ),
      )
    }
    if (name !== token + '/api' || req.method !== 'POST') {
      res.writeHead(404)
      return res.end()
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const data = JSON.parse(raw)
    if (data.turnTest) {
      const test = fixture(),
        [p, d] = test.players
      const snapshot = () => structuredClone({ ...view(test, 0), id: 'turn', details: {} })
      if (data.turnTest === 'energy') {
        test.phase = 'bonus'
        const bonus = snapshot()
        test.phase = 'energy'
        const withPartners = snapshot()
        p.energy.push(...p.hand.splice(0, 3))
        return res.end(JSON.stringify([withPartners, snapshot(), bonus]))
      }
      const paid = data.turnTest === 'paidMove'
      const kind = paid ? 'move' : data.turnTest
      if (kind === 'attack') {
        test.phase = 'attack'
        p.members[0] = p.deck.pop()!
        d.damage = d.entry!.defense - 1
        Object.assign(d.deck.at(-1)!, card(rows.find((r) => r.entityNumber === 'KGND/001B-021')))
      } else if (paid) {
        p.members[0] = p.deck.pop()!
        p.energy.length = p.entry!.cost + 1
      } else p.energy.length = p.entry!.cost
      const start = snapshot()
      const index = choices(test).findIndex((a) => a.kind === kind)
      if (kind === 'attack') {
        test.id = randomUUID()
        const attack = advance(test, 0, { id: test.id, index, version: test.version }, false)
        const pending = attack.game
        if (pending.actor !== 1) throw Error('对手未收到确认')
        const reply = advance(pending, 1, { id: test.id, index: 0, version: pending.version }, false)
        return res.end(
          JSON.stringify([
            start,
            {
              ...view(reply.game, 0),
              id: test.id,
              details: {},
              frames: [...attack.frames[0], ...reply.frames[0]],
            },
            index,
          ]),
        )
      }
      return res.end(JSON.stringify([start, await execute(test, index), index]))
    }
    if (data.result) {
      const g = main!.peer.state.game
      res.end('{}')
      if (
        data.result !== 'PASS' ||
        g.version !== 2 ||
        g.prompt ||
        g.players[0].energy.filter((c) => c.rest).length !== 4 ||
        g.players[0].entry?.key === 49
      )
        done(Error(JSON.stringify(data)))
      else done()
      return
    }
    if (data.fieldTest) {
      const test = fixture(),
        [p, d] = test.players
      d.members = [d.deck.pop()!, d.deck.pop()!, null]
      const optional = data.fieldTest === 'optional'
      const row = rows.find((c) => c.entityNumber === (optional ? 'KGND/001B-034' : 'KGND/001B-035'))!
      Object.assign(p.deck.at(-1)!, card(row))
      act(
        test,
        0,
        test.version,
        choices(test).findIndex((a) => a.kind === 'move'),
      )
      if (!optional) act(test, 0, test.version, 0)
      const pending = structuredClone({
        ...view(test, 0),
        id: 'field',
        details: {},
      })
      return res.end(JSON.stringify([pending, await execute(test, 1)]))
    }
    if (data.responseTest) {
      const test = fixture(),
        [d, p] = test.players
      test.actor = 1
      const block = data.responseTest === 'block'
      const setCard = (c: Piece, n: string) =>
        Object.assign(c, card(rows.find((r) => r.entityNumber === 'KGND/001B-' + n)))
      setCard(d.hand[0], block ? '027' : '088')
      if (block) {
        test.phase = 'attack'
        p.members[0] = p.deck.pop()!
        p.rebirth.push(setCard(p.deck.pop()!, '096'))
      } else setCard(p.deck.at(-1)!, '021')
      act(
        test,
        1,
        test.version,
        choices(test).findIndex((a) => a.kind === (block ? 'attack' : 'move')),
      )
      if (!block && test.actor === 1) act(test, 1, test.version, 0)
      const pending = structuredClone({
        ...view(test, 0),
        id: 'response',
        details: {},
      })
      return res.end(JSON.stringify({ pending, result: await execute(test, 0) }))
    }
    const result =
      data.index === undefined
        ? (await main!.peer.send('sync')).game
        : await main!.action(data.index, data.payment)
    res.end(JSON.stringify(result))
  } catch (e) {
    res.writeHead(500)
    res.end('error')
    done(e)
  }
})
await attachRooms(server)
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const origin = 'http://127.0.0.1:' + (server.address() as import('node:net').AddressInfo).port
const url = 'http://127.0.0.1:' + (server.address() as import('node:net').AddressInfo).port + '/' + token
try {
  if (process.argv.includes('--serve')) {
    main = await seed(fixture())
    console.log(url)
    await new Promise<void>((r, j) => {
      done = (e) => (e ? j(e) : r())
    })
  } else {
    const sizes = ['1280,900', '390,844', '844,390']
    const selected = process.argv.find((arg) => arg.startsWith('--viewport='))?.slice(11)
    if (selected && !sizes.includes(selected)) throw Error('Unsupported viewport: ' + selected)
    for (const size of selected ? [selected] : sizes) {
      main = await seed(fixture())
      const browser = await chromium.launch(
        process.env.VA_BROWSER
          ? { executablePath: process.env.VA_BROWSER }
          : { channel: process.env.CHROME_CHANNEL || 'chrome' },
      )
      let timeout
      try {
        const [width, height] = size.split(',').map(Number)
        const page = await browser.newPage({ viewport: { width, height } })
        if (screenshotDir) {
          mkdirSync(screenshotDir, { recursive: true })
          await page.exposeFunction('captureMatch', async (label: string) => {
            await page.evaluate(async () => {
              await Promise.allSettled([...document.images].map((image) => image.decode()))
              for (const overlay of document.querySelectorAll('.duel :is(dialog[open],.quickActions,.cardMenu)')) {
                const rect = overlay.getBoundingClientRect()
                if (rect.left < -1 || rect.right > innerWidth + 1 || rect.top < -1 || rect.bottom > innerHeight + 1)
                  throw Error('Overlay outside viewport: ' + overlay.className)
              }
              for (const row of document.querySelectorAll('dialog[open] .options')) {
                const tops = Array.from(row.children, (element) => element.getBoundingClientRect().top)
                if (tops.some((top) => Math.abs(top - tops[0]) > 1)) throw Error('Card list wrapped')
              }
            })
            await page.screenshot({
              path: `${screenshotDir}/${width}x${height}-${label}.png`,
              animations: 'disabled',
            })
          })
        }
        await new Promise<void>((r, j) => {
          done = (e) => (e ? j(e) : r())
          page.once('crash', () => j(Error('Browser crashed ' + size)))
          page.on('pageerror', j)
          timeout = setTimeout(() => j(Error('Browser timeout ' + size)), screenshotDir ? 120000 : 65000)
          void page.goto(url).catch(j)
        })
        console.log('PASS', size)
      } finally {
        clearTimeout(timeout)
        await browser.close()
        await main!.peer.room.leave()
        main = null
      }
    }
  }
} finally {
  await main?.peer.room.leave()
  server.closeAllConnections()
  server.close()
  await matchMaker.gracefullyShutdown()
}
