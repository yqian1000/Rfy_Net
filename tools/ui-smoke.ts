import { fixture } from './fixture.ts'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const start = async (...args: string[]) => {
  const p = spawn(process.execPath, args, {
    env: { ...process.env, NODE_ENV: 'test', RFY_TEST_DB: ':memory:' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  children.push(p)
  await Promise.race([
    once(p.stdout, 'data'),
    once(p, 'exit').then(() => {
      throw Error(args[0])
    }),
  ])
}
const children: import('node:child_process').ChildProcess[] = []
const dir = 'artifacts/' + (process.argv[2] || 'after')
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  await start('server/src/main.ts', '--local-demo')
  await start('client/web/dev.ts', '--local-demo')
  if (!process.argv.includes('--rooms'))
    for (const [name, width, height] of [
      ['wide', 1440, 900],
      ['mobile', 390, 844],
    ] as const) {
      const p = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
      const errors: string[] = []
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('dialog', (d) => d.accept())
      p.setDefaultTimeout(6000)
      const shot = async (id: string, selector: string) => {
        await p.waitForSelector(selector)
        await p.evaluate(() =>
          Promise.allSettled([...document.images].filter((x) => x.loading !== 'lazy').map((x) => x.decode())),
        )
        await p.screenshot({ path: dir + '/' + name + '-' + id + '.png', animations: 'disabled' })
      }
      await p.goto('http://localhost:5290/')
      await shot('login', '#local')
      await p.click('#local')
      await shot('home', '.landing')
      await p.click('.menus [data-go=hub]')
      await p.click('.menus [data-go=new]')
      await shot('new', '[data-title=va]')
      await p.click('[data-title=va]')
      await shot('editor', '#results img')
      await p.click('#results .tile')
      if (width < 900) {
        await p.click('#mobilePreview [data-delta="1"]')
        await p.click('#detail .close')
      }
      await p.waitForSelector('#Character .tile')
      await p.click('#save')
      await p.waitForFunction(() => document.querySelector('#status')!.textContent.includes('已保存'))
      await p.click('.bar [data-go=list]')
      await p.waitForSelector('.saved .invalid')
      await p.click('.saved .invalid [data-edit] >> nth=0')
      await p.waitForSelector('#Character .tile')
      await p.click('nav [data-go=home]')
      const api = 'http://localhost:5291/api/'
      const cards = fixture(await (await p.request.get(api + 'cards?title=va')).json())
      const response = await p.request.post(api + 'decks', {
        headers: { Origin: 'http://localhost:5290' },
        data: { name: 'VA', title: 'va', cards },
      })
      assert.equal(response.status(), 200)
      await p.click('.menus [data-go=rooms]')
      await shot('lobby', '.roomTools')
      await p.click('.roomTools [data-go=create]')
      await p.getByText('单机测试', { exact: true }).click()
      await p.click('.roomForm .primary')
      await shot('room', '[data-ready]')
      const dj = fixture(await (await p.request.get(api + 'cards?title=dj')).json(), 'DJ/')
      const other = await p.request.post(api + 'decks', {
        headers: { Origin: 'http://localhost:5290' },
        data: { name: 'M5', title: 'dj', cards: dj },
      })
      assert.equal(other.status(), 200)
      const otherId = String((await other.json()).id)
      await p.click('[data-ready]')
      await shot('opening', '.picker[open]')
      await p.reload()
      await p.waitForSelector('.picker[open]')
      await p.click('.picker .dialogClose')
      await p.click('#player')
      await p.click('#logout')
      await p.waitForSelector('#local')
      assert.deepEqual(errors, [])
      await p.close()
    }
  // Two separate cookie jars, including an invitation opened before signing in.
  const origin = 'http://localhost:5290',
    api = 'http://localhost:5291/api/'
  const errors: string[] = []
  const [a, b] = await Promise.all(
    ['a', 'b'].map(async (name) => {
      const p = await browser.newPage({ reducedMotion: 'reduce' })
      p.setDefaultTimeout(6000)
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('dialog', (d) => d.accept())
      const post = (path: string, data: object) =>
      const select = p.locator('select').filter({ has: p.locator('option', { hasText: 'M5' }) })
      await select.selectOption(otherId)
      await p.getByText(/种卡暂不支持卡效/).click()
      const note = await p.locator('details[open]').innerText()
      for (const [id] of dj.slice(0, -1)) assert.ok(note.includes(id))
      assert.ok(!note.includes(dj.at(-1)![0]))
      await select.selectOption(String((await response.json()).id))
      await p.getByText(/种卡暂不支持卡效/).waitFor({ state: 'detached' })
        p.request.post(api + path, { headers: { Origin: origin }, data })
      assert.equal(
        (await post('auth/register', { email: name + '@example.test', password: 'room-test' })).status(),
        200,
      )
      const cards = fixture(await (await p.request.get(api + 'cards?title=va')).json())
      assert.equal((await post('decks', { name: 'VA', title: 'va', cards })).status(), 200)
      await p.goto(origin)
      return p
    }),
  )
  await a.click('.menus [data-go=create]')
  await a.fill('[name=name]', '两人测试')
  await a.click('.roomForm .primary')
  const invite = await a.inputValue('[aria-label=邀请链接]')
  await b.click('.menus [data-go=rooms]')
  await b.fill('[aria-label=搜索房间]', '两人测试')
  await b.waitForSelector('.roomList h2')
  await b.click('#player')
  await b.click('#logout')
  await b.waitForSelector('#welcome')
  await b.goto(invite)
  await b.fill('#email', 'b@example.test')
  await b.fill('#password', 'room-test')
  await b.click('#submitEmail')
  await b.waitForSelector('[data-ready]')
  await a.click('[data-ready]')
  await b.click('[data-ready]')
  for (const p of [a, b]) {
    await p.click('.picker [data-card] >> nth=0')
    await p.click('.picker .cardMenu [data-action]')
  }
  await b.waitForSelector('.duel[aria-busy=false] .turnBar')
  await b.reload()
  await b.waitForSelector('[data-concede]')
  await b.click('[data-concede]')
  await a.getByText('胜利', { exact: false }).first().waitFor()
  await b.getByText('败北', { exact: false }).first().waitFor()
  await b.click('.controls [data-go=rooms]')
  await b.click('nav [data-go=home]')
  await b.click('[data-go=history]')
  await b.getByText('回顾对局').click()
  await b.waitForSelector('[aria-label=回放进度]')
  assert.deepEqual(errors, [])
  console.log('PASS room search, invitation login, both starters, reload, result and history')
} finally {
  await browser.close()
  for (const p of children) p.kill()
}
