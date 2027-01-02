import { fixture } from './fixture.ts'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const adminPassword = crypto.randomUUID()
const start = async (...args: string[]) => {
  const p = spawn(process.execPath, args, {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      RFY_TEST_DB: ':memory:',
      RFY_ADMIN_CONFIG: 'artifacts/' + adminPassword + '.json',
      RFY_ADMINS: 'test-admin:' + adminPassword,
      RFY_ADMIN: 'on',
    },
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
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
})
try {
  await start('server/src/main.ts', '--local-demo')
  await start('client/web/dev.ts', '--local-demo')
  if (!process.argv.includes('--rooms'))
    for (const [name, width, height] of [
      ['wide', 1440, 900],
      ['mobile', 390, 844],
      ['desktop-small', 1024, 600],
    ] as const) {
      const p = await browser.newPage({
        viewport: { width, height },
        ...(name === 'mobile' && {
          isMobile: true,
          hasTouch: true,
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
        }),
        reducedMotion: 'reduce',
      })
      const errors: string[] = []
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('dialog', (d) => d.accept())
      p.setDefaultTimeout(6000)
      const shot = async (id: string, selector: string) => {
        await p.waitForSelector(selector)
        if (['opening', 'leave', 'concede', 'result'].includes(id)) {
          assert.equal(await p.locator(id === 'result' ? '.resultBody' : selector).evaluate((element) => {
            const rect = element.getBoundingClientRect()
            return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
          }), true, id + ' outside viewport')
        }
        await p.evaluate(() =>
          Promise.allSettled([...document.images].filter((x) => x.loading !== 'lazy').map((x) => x.decode())),
        )
        await p.screenshot({
          timeout: 30000,
          path: dir + '/' + name + '-' + id + '.png',
          animations: 'disabled',
        })
      }
      await p.goto('http://localhost:5290/')
      await shot('login', '#local')
      const webp = await p.locator('.showcase img').first().evaluate((image) =>
        (image as HTMLImageElement).src.includes('.webp?'))
      async function checkCardSize(selector: string, size: number) {
        if (!webp) return
        const url = await p.locator(selector).first().evaluate(async (node) => {
          const image = node as HTMLImageElement
          await image.decode()
          return image.currentSrc
        })
        assert.ok(url.includes('/cards/' + size + '/') && url.includes('.webp?v='), url)
      }
      await checkCardSize('.showcase img', 360)
      await Promise.all([p.waitForEvent('load'), p.click('#local')])
      await shot('home', '.landing')
      await p.locator('.siteStatus').getByText(/Alpha 0\.1/).waitFor()
      await p.locator('.siteStatus').getByRole('button', { name: '问题反馈' }).click()
      const feedback = p.getByRole('dialog', { name: '问题反馈' })
      await feedback.getByLabel('说明').fill('网页回归 · ' + name)
      await feedback.getByRole('button', { name: '提交' }).click()
      await feedback.getByText(/已提交/).waitFor()
      await feedback.getByRole('button', { name: '关闭', exact: true }).click()
      await p.click('[data-go=profile]')
      await p.fill('.personal input', 'Ｆ.u.c.k')
      await p.click('.personal > button')
      await p.getByText(/昵称含敏感词/).waitFor()
      await p.fill('.personal input', '星空Rinりん')
      await p.locator('.personal').getByRole('button', { name: '🐱', exact: true }).click()
      await p.click('.personal > button')
      await p.getByText('资料已保存').waitFor()
      await shot('profile', '#account')
      await p.reload()
      await p.waitForSelector('#player:has-text("星空Rinりん")', {
        state: 'attached',
      })
      assert.equal(await p.textContent('#player b'), '🐱')
      await p.click('.menus [data-go=hub]')
      await p.click('.menus [data-go=new]')
      await shot('new', '[data-title=va]')
      assert.deepEqual(
        (
          await p
            .locator('[data-title]')
            .evaluateAll((els) => els.slice(0, 3).map((e) => e.getAttribute('data-title')))
        ).sort(),
        ['dj', 'th', 'va'],
      )
      assert.ok(await p.isDisabled('[data-title=gu]'))
      await p.click('[data-title=th]')
      await p.waitForSelector('#results [data-card^="TH/"]')
      await p.click('nav [data-go=home]')
      await p.click('.menus [data-go=hub]')
      await p.click('.menus [data-go=new]')
      await p.waitForSelector('#titles')
      await p.click('[data-title=va]')
      await shot('editor', '#results img')
      if (!(await p.locator('#advanced').evaluate((el) => el.hasAttribute('open'))))
        await p.click('#advanced summary')
      const positions = () =>
        p
          .locator('#filters input[type=search], .range, #cardTabs, #results')
          .evaluateAll((els) =>
            els.map((el) => el.getBoundingClientRect().top - els[0].getBoundingClientRect().top),
          )
      const beforeSwitch = await positions()
      await p.click('#tab-Partner')
      const partnerSelect = p.locator('[aria-label=伙伴系列]')
      await partnerSelect.waitFor()
      assert.deepEqual(await positions(), beforeSwitch)
      assert.equal(await p.locator('#advanced .traits').isVisible(), false)
      assert.equal(
        await partnerSelect.evaluate((el) => getComputedStyle(el).fontSize),
        await p.locator('[name=query]').evaluate((el) => getComputedStyle(el).fontSize),
      )
      assert.equal(await p.inputValue('[aria-label=伙伴系列]'), 'va')
      assert.equal(
        (await p.locator('[aria-label=伙伴系列]').boundingBox())!.height,
        (await p.locator('[name=query]').boundingBox())!.height,
      )
      await p.selectOption('[aria-label=伙伴系列]', 'dj')
      await p.waitForSelector('#results [data-card^="DJ/"]')
      await partnerSelect.press('ArrowDown')
      assert.equal(await partnerSelect.inputValue(), 'th')
      await p.waitForSelector('#results [data-card^="TH/"]')
      await p.click('#tab-Character')
      assert.deepEqual(await positions(), beforeSwitch)
      await p.fill('[name=query]', 'KGND/001B-012')
      await p.waitForSelector('#results [data-card^="KGND/001B-012"]')
      await p.fill('[name=query]', 'KGND/001B-001S[VA]')
      await p.waitForSelector('#results [data-card^="KGND/001B-001S"]')
      await checkCardSize('#results .tile img', 180)
      await p.click('#results .tile')
      await checkCardSize(width < 900 ? '#mobilePreview img' : '#preview img', 720)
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
      const dj = fixture(await (await p.request.get(api + 'cards?title=dj')).json(), 'DJ/')
      const gu = fixture(await (await p.request.get(api + 'cards?title=gu')).json(), 'GU/')
      const supported = await p.request.post(api + 'decks', {
        headers: { Origin: 'http://localhost:5290' },
        data: { name: 'DJ', title: 'dj', cards: dj, starter: dj[0][0] },
      })
      assert.equal(supported.status(), 200)
      const djId = String((await supported.json()).id)
      const other = await p.request.post(api + 'decks', {
        headers: { Origin: 'http://localhost:5290' },
        data: { name: 'M5', title: 'gu', cards: gu },
      })
      assert.equal(other.status(), 400)
      const cards = fixture(await (await p.request.get(api + 'cards?title=va')).json())
      const response = await p.request.post(api + 'decks', {
        headers: { Origin: 'http://localhost:5290' },
        data: { name: 'VA', title: 'va', cards, starter: cards[0][0] },
      })
      assert.equal(response.status(), 200)
      await p.click('.menus [data-go=hub]')
      await p.click('.menus [data-go=list]')
      await p.locator('.saved [data-edit]').filter({ hasText: 'VA' }).first().click()
      await p.waitForSelector('#Character .tile:nth-child(50)', { state: 'attached' })
      for (const zone of ['Character', 'Partner']) {
        const clear = await p.locator('#' + zone + ' .tile').evaluateAll((tiles) => {
          const rects = tiles.map((t) => t.getBoundingClientRect())
          return rects.every(
            (r, i) =>
              r.width > 0 &&
              r.height > 0 &&
              rects.slice(i + 1).every((q) => q.left >= r.right || q.top >= r.bottom),
          )
        })
        assert.ok(clear, zone + ' cards overlap')
      }
      await p.click('nav [data-go=competition]')
      await shot('competition', '.menus [data-go=solo]')
      await p.click('.menus [data-go=create]')
      assert.equal(await p.locator('.roomForm').getByText('单机测试').count(), 0)
      await p.check('[name=private]')
      assert.ok(await p.isChecked('[name=private]'))
      await p.click('nav [data-go=competition]')
      await p.click('[data-go=join]')
      await p.fill('[name=code]', 'bad')
      await p.click('.roomForm .primary')
      await p.waitForSelector('.roomForm [role=alert]')
      await p.click('nav [data-go=competition]')
      await p.click('.menus [data-go=rooms]')
      await p.waitForFunction(
        () =>
          Number(document.querySelector('[data-online]')?.textContent) > 0 &&
          document.querySelector('[role=timer]')?.textContent !== '00:00',
      )
      await shot('matching', '.roomBox')
      await p.click('nav [data-go=competition]')
      await p.click('.menus [data-go=solo]')

      await shot('room', '[data-ready]')
      const select = p.locator('.roomPage select')
      await select.selectOption(djId)
      await p.getByText(/种卡暂不支持卡效/).waitFor({ state: 'detached' })
      await select.selectOption(String((await response.json()).id))
      await p.getByText(/种卡暂不支持卡效/).waitFor({ state: 'detached' })
      await select.selectOption(djId)
      await p.click('[data-ready]')
      await p.waitForSelector('#toast:empty', { state: 'attached' })
      await shot('opening', '.picker')
      await checkCardSize('.picker .options img', 360)
      if (name === 'mobile') {
        await p.setViewportSize({ width: 844, height: 390 })
        await shot('rotate', 'html.phoneLandscape')
        await p.setViewportSize({ width, height })
        await p.waitForSelector('.picker[open]', { state: 'visible' })
      }
      assert.equal(await p.locator('.picker .options').evaluate((row) => {
        const fifth = row.children[4]?.getBoundingClientRect()
        if (fifth && fifth.right > row.getBoundingClientRect().right + 1) return false
        row.scrollLeft = row.scrollWidth
        const reachedEnd = row.scrollLeft > 0
        row.scrollLeft = 0
        return reachedEnd || row.scrollWidth === row.clientWidth
      }), true)
      await p.click('.picker [data-action]')
      await p.getByText(/房间对战 · 卡片效果已启用/).waitFor({ state: 'attached' })
      await p.waitForSelector('.picker', { state: 'detached' })
      await p.waitForSelector('.duel[aria-busy=false] [data-concede]', {
        timeout: 20000,
      })
      await p.locator('[data-board-support]').click()
      await feedback.getByText(/自动|附上当前对局/).waitFor()
      await feedback.getByRole('button', { name: '关闭', exact: true }).click()
      await p.click('.turnBar [data-go=competition]')
      await shot('leave', '.matchConfirm[open]:not(.duel *)')
      await p.keyboard.press('Escape')
      await p.click('[data-concede]')
      await shot('concede', '.duel .matchConfirm[open]')
      await p.keyboard.press('Escape')
      await p.waitForSelector('.duel .matchConfirm', { state: 'hidden' })
      await p.click('[data-concede]')
      await p.click('[data-concede-confirm]')
      await shot('result', '.outcome')
      await p.click('.outcome [data-go=competition]')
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
        p.request.post(api + path, { headers: { Origin: origin }, data })
      assert.equal(
        (
          await post('auth/register', {
            email: name + '@example.test',
            password: 'room-test',
          })
        ).status(),
        200,
      )
      const cards = fixture(await (await p.request.get(api + 'cards?title=va')).json())
      assert.equal(
        (
          await post('decks', {
            name: 'VA',
            title: 'va',
            cards,
            starter: cards[0][0],
          })
        ).status(),
        200,
      )
      await p.goto(origin)
      return p
    }),
  )
  for (const page of [a, b]) await page.click('nav [data-go=competition]')
  await a.click('.menus [data-go=rooms]')
  await a.waitForSelector('.roomBox [role=status]')
  await a.click('.roomBox [data-go=competition]')
  await b.click('.menus [data-go=rooms]')
  await b.waitForSelector('.roomBox [role=status]')
  await a.click('.menus [data-go=rooms]')
  for (const page of [a, b]) await page.waitForSelector('[data-ready]')
  assert.equal(await a.textContent('.roomActions code'), await b.textContent('.roomActions code'))
  for (const page of [a, b]) await page.click('nav [data-go=competition]')
  await a.click('.menus [data-go=create]')
  await a.fill('[name=name]', '离房测试')
  await a.click('.roomForm .primary')
  const waitingUrl = await a.inputValue('[aria-label=邀请链接]')
  await b.goto(waitingUrl)
  await b.waitForSelector('[data-ready]')
  await a.click('nav [data-go=competition]')
  await a.click('.menus [data-go=join]')
  await a.getByText(/重新连接 · 离房测试/).click()
  await a.waitForSelector('[data-ready]')
  await a.getByText('退出房间', { exact: true }).click()
  await b.waitForFunction(() => document.querySelector('.roomSeats')?.textContent?.includes('房主 · 我'))
  await a.click('nav [data-go=competition]')
  await b.getByText('退出房间', { exact: true }).click()
  await b.click('nav [data-go=competition]')
  await a.waitForFunction(
    async (url) =>
      !(await (await fetch(url, { credentials: 'include' })).json()).some(
        (r: { name: string }) => r.name === '离房测试',
      ),
    api + 'rooms',
  )
  await a.click('.menus [data-go=create]')
  await a.fill('[name=name]', '两人测试')
  await a.click('.roomForm .primary')
  const invite = await a.inputValue('[aria-label=邀请链接]')
  await b.click('.menus [data-go=rooms]')

  await b.waitForSelector('.roomBox')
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
  for (const p of [a, b]) await p.waitForSelector('.duel')
  for (const zone of ['.mine .discard', '.away .discard', '.mine .power', '.away .power', '.mine .retire', '.away .retire', '.mine .rebirth', '.away .rebirth']) {
    await b.locator(zone).click()
    await b.waitForSelector('.pileBox[open]')
    await b.click('[data-closepile]')
  }
  for (const p of [a, b]) await p.click('.picker [data-action]')
  await b.waitForSelector('.duel[aria-busy=false] .turnBar')
  await b.reload()
  await b.waitForSelector('.duel[aria-busy=false] .turnBar')
  await b.waitForSelector('[data-concede]')
  await b.click('[data-concede]')
  await b.click('[data-concede-confirm]')
  await a.getByText('胜利', { exact: false }).first().waitFor()
  await b.getByText('败北', { exact: false }).first().waitFor()
  await a.screenshot({ path: dir + '/win.png', animations: 'disabled' })
  await a.getByText('You Win', { exact: true }).waitFor()
  await b.getByText('You Lose', { exact: true }).waitFor()
  await a.getByText('再来一局', { exact: true }).click()
  await b.getByText('同意再来一局', { exact: true }).click()
  await a.click('.picker [data-go=competition]')
  await a.screenshot({ path: dir + '/leave.png', animations: 'disabled' })
  await a.getByRole('button', { name: '确认离开' }).click()
  await b.getByText(/胜利 · 对手离开房间/).waitFor()
  await b.click('.outcome [data-go=competition]')
  await b.click('nav [data-go=home]')
  await b.click('[data-go=history]')
  await b.getByText('回顾对局').first().click()
  await b.waitForSelector('[aria-label=回放进度]')
  const admin = async (path: string, data?: object) => {
    const response = await a.request.fetch(api + 'admin/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { Origin: origin },
      data,
    })
    assert.equal(response.status(), 200)
    return response.json()
  }
  await admin('login', { name: 'test-admin', password: adminPassword })
  const { user } = await (await a.request.get(api + 'auth/me')).json()
  const { version } = await admin('players/' + user.uid)
  await admin('players/' + user.uid + '/freeze', {
    version,
    requestId: crypto.randomUUID(),
    confirm: String(user.uid),
    duration: 3600,
    reason: '测试违规昵称',
  })
  await a
    .locator('#message')
    .filter({ hasText: /解除时间.*测试违规昵称/ })
    .waitFor()
  await a.fill('#email', 'a@example.test')
  await a.fill('#password', 'room-test')
  await a.click('#submitEmail')
  await a
    .locator('#emailError')
    .filter({ hasText: /解除时间.*测试违规昵称/ })
    .waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS match cancellation, invitation login, opening selection, result and history')
} finally {
  await browser.close()
  for (const p of children) p.kill()
}
