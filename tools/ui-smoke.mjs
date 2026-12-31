import { fixture } from './fixture.mjs'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const start = async (...args) => {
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
const children = []
const dir = 'artifacts/' + (process.argv[2] || 'after')
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  await start('server/src/main.js', '--local-demo')
  await start('client/web/dev.js', '--local-demo')
  for (const [name, width, height] of [
    ['wide', 1440, 900],
    ['mobile', 390, 844],
  ]) {
    const p = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('dialog', (d) => d.accept())
    p.setDefaultTimeout(6000)
    const shot = async (id, selector) => {
      await p.waitForSelector(selector)
      await p.evaluate(() =>
        Promise.allSettled(
          [...document.images].filter((x) => x.loading !== 'lazy').map((x) => x.decode()),
        ),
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
    await p.waitForFunction(() => document.querySelector('#status').textContent.includes('已保存'))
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
    await p.click('.menus [data-go=practice]')
    await shot('practice', '#page select, #page .shelf')
    await p.click('[data-start]')
    await shot('opening', '.picker[open]')
    await p.reload()
    await p.click('.menus [data-go=practice]')
    await p.click('[data-resume]')
    await p.waitForSelector('.picker[open]')
    await p.click('.picker .dialogClose')
    await p.click('#player')
    await p.click('#logout')
    await p.waitForSelector('#local')
    assert.deepEqual(errors, [])
    await p.close()
  }
} finally {
  await browser.close()
  for (const p of children) p.kill()
}
