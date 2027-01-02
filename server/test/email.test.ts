import { strict as assert } from 'node:assert'
import type { IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import { test } from 'node:test'

test('email links verify ownership, expire after use and reset every login session', async (t) => {
  process.env.NODE_ENV = 'test'
  process.env.RFY_TEST_DB = ':memory:'
  process.env.RFY_MAIL_KEY = 'test-key'
  process.env.RFY_MAIL_FROM = 'RFY <test@example.test>'
  const { emailAuth, emailRecovery } = await import('../src/email.ts')
  const { current } = await import('../src/store.ts')
  const links: URL[] = []
  t.mock.method(globalThis, 'fetch', async (address: string, options: RequestInit) => {
    assert.equal(address, 'https://api.resend.com/emails')
    const payload = JSON.parse(String(options.body))
    assert.deepEqual(payload.to, ['player@example.test'])
    links.push(new URL(payload.text.split('\n').at(-1)!))
    return new Response('{}')
  })
  function request(data: object) {
    return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      headers: { 'content-type': 'application/json' },
    }) as unknown as IncomingMessage
  }
  const account = { email: 'player@example.test', password: 'first-password' }
  assert.deepEqual(await emailAuth(request(account), true, ''), { verification: true })
  assert.equal((await emailAuth(request(account), false, '')).error, 'unverified')
  const verify = new URLSearchParams(links[0].hash.slice(1)).get('verify')
  assert.equal((await emailRecovery(request({ token: verify, password: 'wrong-password' }), 'verify')).status, 401)
  assert.equal((await emailRecovery(request({ token: verify, password: account.password }), 'verify')).status, 200)
  assert.equal((await emailRecovery(request({ token: verify, password: account.password }), 'verify')).status, 400)
  const first = (await emailAuth(request(account), false, '')).session!
  const other = (await emailAuth(request(account), false, '')).session!
  assert.ok(current(first) && current(other))
  assert.equal((await emailRecovery(request({ email: account.email }), 'reset-request')).status, 200)
  const reset = new URLSearchParams(links[1].hash.slice(1)).get('reset')
  const next = { ...account, password: 'second-password' }
  assert.equal((await emailRecovery(request({ token: reset, password: next.password }), 'reset')).status, 200)
  assert.equal((await emailRecovery(request({ token: reset, password: next.password }), 'reset')).status, 400)
  assert.equal(current(first), undefined)
  assert.equal(current(other), undefined)
  assert.equal((await emailAuth(request(account), false, '')).error, 'invalid_credentials')
  assert.ok(current((await emailAuth(request(next), false, '')).session!))
})
