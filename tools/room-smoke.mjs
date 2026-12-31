import { Server, Room } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
class Probe extends Room {
  maxClients = 2
  onCreate() {
    this.onMessage('ready', () => this.broadcast('seats', this.clients.length))
  }
}
const http = createServer()
const server = new Server({
  transport: new WebSocketTransport({ server: http }),
  greet: false,
  gracefullyShutdown: false,
})
server.define('probe', Probe)
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  await server.listen(0, '127.0.0.1')
  const origin = 'http://127.0.0.1:' + http.address().port
  let id
  const pages = []
  for (let i = 0; i < 2; i++) {
    const p = await browser.newPage()
    pages.push(p)
    await p.goto(origin + '/')
    await p.addScriptTag({ path: 'node_modules/@colyseus/sdk/dist/colyseus.js' })
    const joined = await p.evaluate(async (id) => {
      const client = new Colyseus.Client(location.origin)
      window.room = await (id ? client.joinById(id) : client.create('probe'))
      window.room.onMessage('seats', (n) => (window.seats = n))
      return window.room.roomId
    }, id)
    if (id) assert.equal(joined, id)
    id = joined
  }
  await pages[1].evaluate(() => window.room.send('ready'))
  for (const p of pages) await p.waitForFunction(() => window.seats === 2, null, { timeout: 5000 })
  console.log('PASS two browser contexts joined and received the same seat count')
} finally {
  await browser.close()
  await server.gracefullyShutdown(false)
}
