import type { Row, Catalog } from './types.ts'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const browsers = [
  process.env.DECKLOG_BROWSER,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter((x): x is string => !!x)
    .flatMap((dir) => [
      join(dir, 'Google/Chrome/Application/chrome.exe'),
      join(dir, 'Microsoft/Edge/Application/msedge.exe'),
    ]),
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]
const installed = [...new Set(browsers.filter((path): path is string => !!path && existsSync(path)))]
type Imported = ReturnType<typeof parse> & { offline?: boolean }
const pending = new Map<string, Promise<Imported>>()
const cache = new Map<string, { deck: Imported; until: number }>()
const directory = new URL('../storage/decklog/', import.meta.url)
const cacheFile = (code: string) => new URL('deck-' + code + '.json', directory)
const normalize = (s: string) => s.normalize('NFKC').trim().replaceAll('\u03b1', 'a').toUpperCase()
const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()

const seriesKey = (value: string) => normalize(value).replace(/\s+/g, '')

function parse(html: string, code: string) {
  const heading = html.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || ''
  const name = decode(heading.replace(/<[^>]*>/g, '')).match(/デッキ名「([\s\S]+)」のデッキ/)?.[1]
  // One rendered container includes the same title on its image and detail button.
  const blocks = html
    .split(/<div\b[^>]*\bclass="[^"]*\bcard-container\b[^"]*\bcard-view\b[^"]*"[^>]*>/i)
    .slice(1)
  if (!blocks.length) throw Error('未读到卡组，请检查代码、公开状态和服务器网络。')
  const rows = blocks.map((block) => {
    const image = block.match(/<img\b[^>]*\bcard-view-item\b[^>]*>/i)?.[0]
    const title = image?.match(/\btitle="([^"]*)"/i)?.[1]
    const id = title && decode(title).split(/\s+[:：]\s*/)[0]
    const quantity = block.match(/<span\b[^>]*\bclass="[^"]*\bnum\b[^"]*"[^>]*>\s*(\d+)\s*<\/span>/i)
    const count = quantity ? Number(quantity[1]) : 1
    if (!id || !id.includes('/') || !Number.isSafeInteger(count) || count < 1 || count > 53)
      throw Error('DeckLog 卡号或张数解析失败，已停止导入。')
    return [id, count] as [string, number]
  })
  const summary = html.split(/<\/h2>/i)[1]?.split(/<h3\b|<canvas\b/i)[0] || ''
  const text = decode(summary.replace(/<[^>]*>/g, '\n').replace(/&nbsp;|&#160;/gi, ' '))
  const seriesName = text.match(/作品区分\s*[：:]\s*([^\n]+)/)?.[1].trim()
  return {
    code,
    name: (name?.trim() || 'DeckLog ' + code).slice(0, 48),
    seriesName,
    rows,
    time: undefined as number | undefined,
  }
}

async function download(code: string) {
  const url = 'https://decklog.bushiroad.com/view/' + code
  const deadline = Date.now() + 8000
  // Static and server-rendered responses can be read directly.
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1800) })
    if (res.ok) {
      const html = await res.text()
      if (html.includes('card-view-item')) return parse(html, code)
    }
  } catch {
    /* A browser may use the system proxy or require client rendering. */
  }
  let failure = 'DeckLog 需要在服务器安装 Chrome 或 Edge，或配置 DECKLOG_BROWSER。'
  for (const browser of installed) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    try {
      const html = await render(browser, url, remaining)
      return parse(html, code)
    } catch (error) {
      const err = error as NodeJS.ErrnoException
      failure = err.code ? '无法启动服务器浏览器，请检查安装和权限。' : err.message
    }
  }
  throw Error(failure)
}

// Each job owns an isolated profile. Wait for the actual card elements in real time.
async function render(browser: string, url: string, timeout: number) {
  const profile = await mkdtemp(join(tmpdir(), 'rfy-decklog-'))
  const deadline = Date.now() + timeout
  let child,
    socket: WebSocket | undefined,
    exited = false
  try {
    child = spawn(
      browser,
      [
        '--headless',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--user-data-dir=' + profile,
        '--remote-debugging-port=0',
        '--remote-debugging-address=127.0.0.1',
        url,
      ],
      { windowsHide: true, stdio: 'ignore' },
    )
    child.once('error', () => {
      exited = true
    })
    child.once('exit', () => {
      exited = true
    })
    let port: number | undefined,
      sequence = 0,
      reason = '服务器浏览器未能启动，请检查浏览器配置。'
    while (Date.now() < deadline && !exited) {
      await delay(120)
      if (!socket) {
        port ??=
          Number(
            (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0],
          ) || undefined
        if (!port) continue
        const targets = await fetch('http://127.0.0.1:' + port + '/json/list', {
          signal: AbortSignal.timeout(Math.max(1, Math.min(800, deadline - Date.now()))),
        })
          .then((r) => r.json())
          .catch(() => [])
        const page = targets.find(
          (t: { type: string; url: string; webSocketDebuggerUrl: string }) =>
            t.type === 'page' &&
            (t.url === url || t.url === url + '/') &&
            t.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:' + port + '/devtools/page/'),
        )
        if (!page) continue
        socket = new WebSocket(page.webSocketDebuggerUrl)
        socket.onerror = () => {}
        reason = 'DeckLog 读取超时，未取得完整的 53 张卡片，请检查服务器网络或稍后重试。'
      }
      if (socket.readyState === WebSocket.CLOSED) throw Error('服务器浏览器连接已关闭，请重试。')
      if (socket.readyState !== WebSocket.OPEN) continue
      const id = ++sequence
      const result = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), Math.min(800, deadline - Date.now()))
        socket!.onmessage = (event) => {
          const message = JSON.parse(event.data)
          if (message.id !== id) return
          clearTimeout(timer)
          resolve(message.result?.result?.value)
        }
        socket!.send(
          JSON.stringify({
            id,
            method: 'Runtime.evaluate',
            params: {
              expression: `document.documentURI.startsWith('chrome-error://') ? 'network-error' :
            location.origin+location.pathname.replace(/\\/$/,'') === ${JSON.stringify(url)}
            && [...document.querySelectorAll('.card-container.card-view')]
              .reduce((n,el)=>n+(el.querySelector('img.card-view-item[title]')?
                Number(el.querySelector('.num')?.textContent??1):0),0)===53
            && document.documentElement.outerHTML`,
              returnByValue: true,
            },
          }),
        )
      })
      if (result === 'network-error') throw Error('服务器浏览器无法连接 DeckLog，请检查网络或代理。')
      if (typeof result === 'string' && result.includes('card-view-item')) return result
    }
    throw Error(reason)
  } finally {
    socket?.close()
    if (child && !exited) child.kill()
    void rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

async function readDeck(code: string): Promise<Imported> {
  // Fixture-based tests must never read or overwrite a player's cached lists.
  const persist = !process.env.NODE_TEST_CONTEXT
  const previous = persist
    ? await readFile(cacheFile(code), 'utf8')
        .then(JSON.parse)
        .catch(() => null)
    : null
  const valid =
    previous?.code === code &&
    typeof previous.seriesName === 'string' &&
    previous.seriesName &&
    Array.isArray(previous.rows) &&
    Number.isFinite(previous.time)
  if (valid && Date.now() - previous.time < 300000) return previous
  try {
    const deck = await download(code)
    if (!deck.seriesName || deck.rows.reduce((sum, [, n]) => sum + n, 0) !== 53) return deck
    deck.time = Date.now()
    if (persist)
      await mkdir(directory, { recursive: true })
        .then(() => writeFile(cacheFile(code), JSON.stringify(deck)))
        .catch(() => {})
    return deck
  } catch (err) {
    if (valid && Date.now() - previous.time < 86400000) return { ...previous, offline: true }
    throw err
  }
}

async function getDeck(code: string) {
  const hit = cache.get(code)
  if (hit && hit.until > Date.now()) return hit.deck
  if (pending.has(code)) return pending.get(code)!
  if (pending.size >= 2) throw Error('正在导入其他卡组，请稍后重试。')
  const job = readDeck(code)
    .then((deck) => {
      if (cache.size >= 100) cache.delete(cache.keys().next().value!)
      if (!deck.offline && deck.time) cache.set(code, { deck, until: deck.time + 300000 })
      return deck
    })
    .finally(() => pending.delete(code))
  pending.set(code, job)
  return job
}

export async function importDecklog(
  input: string,
  catalog: Catalog,
  pools: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
  series: { id: string; name: string }[],
) {
  const code = normalize(input || '').match(
    /^(?:HTTPS:\/\/DECKLOG\.BUSHIROAD\.COM\/VIEW\/)?([A-Z0-9]{3,12})\/?(?:[?#].*)?$/,
  )?.[1]
  if (!code) throw Error('请输入 DeckLog 代码或日本站公开卡组链接。')
  const { name, rows, offline, time, seriesName } = await getDeck(code)
  if (!seriesName) throw Error('导入失败：无法读取 DeckLog 卡组所属系列。')
  const title = series.find((t) => seriesKey(t.name) === seriesKey(seriesName))
  const pool = title && pools.get(title.id)
  if (!title || !pool?.size) throw Error('导入失败：项目中没有该系列「' + seriesName + '」。')
  const index = new Map([...catalog.keys()].map((id) => [normalize(id), id]))
  const cards = new Map(),
    missing = new Set()
  const totals = { Character: 0, Rebirth: 0, Partner: 0 }
  for (const [raw, count] of rows) {
    const id = catalog.has(raw) ? raw : index.get(normalize(raw))
    if (!id) {
      missing.add(raw)
      continue
    }
    cards.set(id, (cards.get(id) || 0) + count)
    totals[catalog.get(id)!.card.type] += count
  }
  if (missing.size) throw Error('导入失败：项目中缺少卡片 ' + [...missing].join('、'))
  const outside = [...cards.keys()].filter((id) => !pool.has(id))
  if (outside.length) throw Error('导入失败：该系列卡池不包含 ' + outside.join('、'))
  const main = totals.Character + totals.Rebirth
  if (main !== 50 || totals.Partner !== 3)
    throw Error('读取到主卡组 ' + main + ' 张、伙伴 ' + totals.Partner + ' 张，数量不完整，未导入。')
  return { code, name, title: title.id, cards: [...cards], totals, cachedAt: offline ? time : undefined }
}
