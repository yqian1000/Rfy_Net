import { belongsToPool } from '../src/pool.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { importDecklog } from '../src/decklog.ts'

type Print = import('../src/types.ts').Row & import('../src/types.ts').PoolCard
const rows: Print[] = JSON.parse(readFileSync(new URL('../data/hp/cards.json', import.meta.url), 'utf8'))
const catalog = new Map(rows.map((row) => [row.cardNumber, { row, card: row }]))
const hp = { id: 'hp', name: 'ホロライブプロダクション' }
const load = (code: string) => importDecklog(code, catalog, new Map([['hp', catalog]]), [hp])

test('1UGTBE imports the public Blue Archive list including single copies', async (t) => {
  const ba: Print[] = JSON.parse(readFileSync(new URL('../data/ba/cards.json', import.meta.url), 'utf8'))
  const cards = new Map(ba.map((row) => [row.cardNumber, { row, card: row }]))
  const entries = [
    ['001B-031', 4],
    ['004B-075', 4],
    ['004B-021', 4],
    ['003B-001', 2],
    ['003B-047', 2],
    ['002B-001', 1],
    ['002B-026', 4],
    ['002B-030', 3],
    ['001B-037', 4],
    ['004B-019', 1],
    ['002B-034', 3],
    ['004B-011', 1],
    ['004B-025', 1],
    ['002B-048', 4],
    ['001T-005', 3],
    ['004B-060', 1],
    ['001B-098', 4],
    ['004B-094', 4],
    ['002B-P020'],
    ['002B-P020'],
    ['002B-P020'],
  ]
  const html =
    '<h2>デッキ名「アズサアライブ」のデッキ</h2><div>作品区分： <span>「ブルーアーカイブ」シリーズ</span></div>' +
    entries
      .map(
        ([id, n]) =>
          '<div class="card-container card-view"><img class="card-view-item is-select" title="BA/' +
          id +
          ' : card">' +
          (n ? '<span class="num">' + n + '</span>' : '') +
          '</div>',
      )
      .join('')
  t.mock.method(globalThis, 'fetch', async () => new Response(html))
  const d = await importDecklog('1UGTBE', cards, new Map([['ba', cards]]), [
    { id: 'ba', name: '「ブルーアーカイブ 」シリーズ' },
  ])
  assert.equal(d.name, 'アズサアライブ')
  assert.equal(d.cards.length, 19)
  assert.equal(new Map(d.cards).get('BA/002B-P020'), 3)
  assert.deepEqual(d.totals, { Character: 42, Rebirth: 8, Partner: 3 })
})

test('4RXUN reads the image once per container and combines the three partners', async (t) => {
  const entries = [
    ['003E-002', 4],
    ['001B-035', 2],
    ['003T-003', 2],
    ['003E-026', 3],
    ['001B-042', 2],
    ['003T-007', 2],
    ['001B-001', 4],
    ['001B-036', 4],
    ['001B-039', 2],
    ['001B-053', 3],
    ['004T-005', 4],
    ['006T-001', 4],
    ['003E-020', 4],
    ['001B-059', 2],
    ['003E-003', 4],
    ['001B-114', 4],
    ['001B-P001'],
    ['001B-P001'],
    ['001B-P001'],
  ]
  const html =
    '<h2>デッキ名「連パン2号」のデッキ</h2><div>作品区分： ホロライブプロダクション</div>' +
    entries
      .map(([id, n]) => {
        const title = 'title="HP/' + id + ' : card"'
        return (
          '<div class="card-container card-view"><img class="card-view-item is-select" ' +
          title +
          '>' +
          '<span class="card-ctrl card-detail" ' +
          title +
          '></span>' +
          (n ? '<span class="num">' + n + '</span>' : '') +
          '</div>'
        )
      })
      .join('')
  const url = 'https://decklog.bushiroad.com/view/4RXUN'
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(html))
  await assert.rejects(load('https://example.org/view/4RXUN'), /DeckLog/)
  const draft = await load(' 4rxun ')
  assert.equal(draft.name, '連パン2号')
  assert.equal(draft.title, 'hp')
  assert.deepEqual(draft.totals, { Character: 42, Rebirth: 8, Partner: 3 })
  assert.equal(new Map(draft.cards).get('HP/001B-P001'), 3)
  assert.deepEqual(await load(url), draft)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(fetch.mock.calls[0].arguments[0], url)
  await assert.rejects(
    importDecklog('4RXUN', catalog, new Map([['other', catalog]]), [{ id: 'other', name: '其他系列' }]),
    /导入失败：项目中没有该系列/,
  )
  const incomplete = new Map(catalog)
  incomplete.delete('HP/001B-P001')
  await assert.rejects(
    importDecklog('4RXUN', incomplete, new Map([['hp', catalog]]), [hp]),
    /导入失败：项目中缺少卡片 HP\/001B-P001/,
  )
  await assert.rejects(
    importDecklog(
      '4RXUN',
      catalog,
      new Map([
        ['hp', incomplete],
        ['other', catalog],
      ]),
      [hp, { id: 'other', name: '其他系列' }],
    ),
    /导入失败：该系列卡池不包含/,
  )
})

test('missing series label cannot be inferred from known cards', async (t) => {
  const html =
    '<h2>Deck</h2><div class="card-container card-view"><img class="card-view-item" title="HP/003E-002 : card"></div>'
  t.mock.method(globalThis, 'fetch', async () => new Response(html))
  await assert.rejects(load('NOINFO'), /导入失败：无法读取 DeckLog 卡组所属系列/)
})

// Public DeckLog rows observed on 2026-12-30. Preserve print suffixes and repeated partners.
for (const [code, work, entries] of [
  [
    '1HVV7Q',
    'va',
    'B-049:4 T-010S:3 B-003:4 B-002:4 B-068:3 B-021:4 T-015S:4 B-016:3 B-065S:4 B-088S:4 T-003S:1 B-056:4 B-094S:4 B-095c:4 B-P002 B-P002 B-P002',
  ],
  [
    '100CF6',
    'gp',
    'GP/001C-011CR:1 GP/001C-011UR:1 BD/001B-016:4 BD/001B-025:4 BD/001B-017:4 BD/001B-022:4 BD/001B-028:4 BD/001B-030:2 GP/001B-022:2 BD/001B-019:4 BD/001B-020:3 BD/001B-029:3 GP/001B-033:1 GP/002B-019:1 GP/002B-020:1 BD/001B-018:2 GP/002B-022:1 GP/001B-097:4 GP/001B-100:1 BD/001B-153:3 HG/001B-P002SP HG/001B-P004SP HG/001B-P005SP',
  ],
  [
    '2F5EJU',
    're',
    '004E-007SP:3 001B-001:4 003E-001:2 003E-003:1 003E-003SP:1 003E-005:2 003E-005SP:1 004E-004SP:1 PR-0073S:3 003E-006:3 001B-009:1 001B-009S:1 004E-006:2 004E-009:3 003E-004:4 001E-004:4 001B-011S:1 002B-017S:1 001E-006:1 002B-012:2 002B-012S:1 001B-089SR＋:4 002B-091SP:4 004E-P012 PR-0088 PR-0089',
  ],
])
  test(code + ' imports all 53 cards', async (t) => {
    const read = (path: string) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
    const title = read('rules/title-series-card-map.json').titles.find(
      (r: { titleid: string }) => r.titleid === work,
    )
    const rows: Print[] = (work === 'gp' ? ['gp', 'hg'] : [work]).flatMap((dir) =>
      read('data/' + dir + '/cards.json'),
    )
    const cards = new Map(rows.map((card) => [card.cardNumber, { card, row: card }]))
    const extras = new Set<string>(title.extraCardsNumber)
    const pool = new Map(
      [...cards].filter(([, entry]) => belongsToPool(entry.card, work, title.seriesIds, extras)),
    )
    if (work === 'gp')
      assert.ok(rows.some((r) => r.workId === 'hg' && r.type === 'Character' && !pool.has(r.cardNumber)))
    const html =
      '<h2>Deck</h2><div>作品区分：<span>' +
      title.seriesName +
      '</span></div>' +
      entries
        .split(' ')
        .map((entry) => {
          const [suffix, n] = entry.split(':')
          const id = work === 'va' ? 'KGND/001' + suffix + '[VA]' : work === 're' ? 'RE/' + suffix : suffix
          return (
            '<div class="card-container card-view"><img class="card-view-item is-select" title="' +
            id +
            ' : card">' +
            (n ? '<span class="num">' + n + '</span>' : '') +
            '</div>'
          )
        })
        .join('')
    t.mock.method(globalThis, 'fetch', async () => new Response(html))
    const deck = await importDecklog(code, cards, new Map([[work, pool]]), [
      { id: work, name: title.seriesName },
    ])
    assert.deepEqual(deck.totals, { Character: 42, Rebirth: 8, Partner: 3 })
  })
