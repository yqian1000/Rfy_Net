import { useLayoutEffect, useRef, useState, useEffect, useMemo, type CSSProperties } from 'react'
import { copyLimit, inspectDeck } from '@rfy/deck-rules'
import type { Card, Deck, Series } from '@rfy/contracts'
import { request, ruleMessage, tip, guardEditor } from '../public/arena.ts'
import { Icon, img } from './visuals.tsx'
const types = { Character: '成员卡', Rebirth: 'Rebirth 卡', Partner: '伙伴卡' }
type Kind = keyof typeof types
const kinds = Object.keys(types) as Kind[]
const ranges = [
  ['attack', '攻击力'],
  ['defense', '防御力'],
  ['cost', '费用'],
] as const
export interface Print extends Card {
  workId?: string
  id: string
  type: Kind
  rarity: string
  attributes: string[] | null
  tags: string[]
  attack?: number
  defense?: number
  cost?: number
}
const normalize = (s: unknown) =>
  String(s ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
const collator = new Intl.Collator('ja', { numeric: true })
const compare = (a: Print, b: Print) =>
  (a.type === 'Character' ? Number(b.cost) - Number(a.cost) : 0) || collator.compare(a.id, b.id)

export function Editor({
  source,
  title,
  prints,
  refresh,
}: {
  source: Deck & { code?: string }
  title: Series
  prints: Print[]
  refresh: () => void
}) {
  const rules = title.rules
  const [library, setLibrary] = useState(prints)
  const pool = useMemo(() => new Map(library.map((c) => [c.id, c])), [library])
  const [deck, update] = useState(source)
  const [cards, setCards] = useState(() => new Map(source.cards.filter(([id]) => pool.has(id))))
  const [dirty, mark] = useState(!!source.code || cards.size !== source.cards.length)
  const [busy, setBusy] = useState(false)
  const [kind, tab] = useState<Kind>('Character')
  const [filters, filter] = useState(() => new FormData())
  const [selected, select] = useState<string>()
  const [sync, setSync] = useState('idle')
  const results = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    board = useRef<HTMLElement>(null)
  const starterDialog = useRef<HTMLDialogElement>(null)
  const [partnerSeries, setPartnerSeries] = useState(title.id)
  const [series, setSeries] = useState<Series[]>([])
  useEffect(() => {
    request('series')
      .then(setSeries)
      .catch(() => tip('系列加载失败'))
  }, [])
  const starters = library.filter(
    (c) => cards.has(c.id) && c.type === 'Character' && c.cost != null && c.cost <= 2,
  )
  const starter = starters.find((c) => c.id === deck.starter)
  const check = inspectDeck(pool, cards, rules)
  if (!starter) check.errors.push('请设置初始参赛卡（2 费及以下成员）')
  useLayoutEffect(() => guardEditor(check.errors, dirty), [check.errors, dirty])
  useEffect(() => {
    const compact = matchMedia('(max-height: 720px), (max-width: 700px)')
    const fit = () => {
      ;(document.getElementById('advanced') as HTMLDetailsElement).open = !compact.matches
    }
    fit()
    compact.addEventListener('change', fit)
    if (source.code) tip('已导入 ' + source.code + '，请检查后保存')
    return () => compact.removeEventListener('change', fit)
  }, [source])
  const attribute = normalize(filters.get('query'))
  const missing = library.filter((c) => c.type === 'Character' && c.attributes == null).length
  useEffect(() => {
    if (!attribute || !missing || sync !== 'idle') return
    const timer = setTimeout(async () => {
      setSync('loading')
      try {
        const traits = new Map<string, string[]>(
          await request('attributes?title=' + encodeURIComponent(title.id)),
        )
        setLibrary((old) => old.map((c) => (traits.has(c.id) ? { ...c, attributes: traits.get(c.id)! } : c)))
      } catch {
        /* Keep local traits when offline. */
      } finally {
        setSync('done')
      }
    }, 450)
    return () => clearTimeout(timer)
  }, [attribute, missing, sync, title])
  const filtered = useMemo(() => {
    const flags = filters.getAll('trait').map(String)
    const query = normalize(filters.get('query')),
      effect = normalize(filters.get('effect'))
    return library.filter(
      (c) =>
        [c.id, c.name, ...(c.attributes ?? [])].some((t) => normalize(t).includes(query)) &&
        normalize(c.effect).includes(effect) &&
        (c.type !== 'Partner' || c.workId === partnerSeries) &&
        (c.type === 'Partner' ||
          !flags.length ||
          flags.some((f) => (f === 'normal' ? !c.tags.length : c.tags.includes(f)))) &&
        ranges.every(([k]) => {
          const lo = filters.get(k + 'Min'),
            hi = filters.get(k + 'Max'),
            n = c[k]
          return (!lo && !hi) || (n != null && (!lo || n >= Number(lo)) && (!hi || n <= Number(hi)))
        }),
    )
  }, [filters, library, partnerSeries])
  const matches = useMemo(() => filtered.filter((c) => c.type === kind).sort(compare), [filtered, kind])
  useLayoutEffect(() => {
    results.current!.scrollTop = 0
    if (!dialog.current?.open) select((id) => (matches.some((c) => c.id === id) ? id : matches[0]?.id))
  }, [matches])
  const groups = useMemo(
    () => [...cards].flatMap(([id, n]) => Array<Print>(n).fill(pool.get(id)!)).sort(compare),
    [cards, pool],
  )
  useLayoutEffect(() => {
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const grid = target as HTMLElement,
          h = (grid.firstElementChild as HTMLElement)?.offsetHeight
        if (!h) continue
        grid.style.setProperty('--row-height', grid.clientHeight + 'px')
        const steps = Number(grid.style.getPropertyValue('--steps'))
        grid.style.setProperty(
          '--stride',
          Math.max(0, Math.min(h + 3, (grid.clientHeight - h) / Math.max(1, steps))) + 'px',
        )
      }
    })
    board.current!.querySelectorAll('.grid').forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [groups])
  function label(c: Print) {
    const n = copyLimit(c, rules)
    return n == null ? '' : n === 0 ? '禁用' : '限 ' + n + ' 张'
  }
  function full(c: Print) {
    const max = copyLimit(c, rules)
    return max != null && groups.filter((x) => x.entityNumber === c.entityNumber).length >= max
  }
  function adjust(c: Print, delta: number) {
    select(c.id)
    const next = new Map(cards),
      n = (cards.get(c.id) || 0) + delta
    if (n < 0) return
    if (n) next.set(c.id, n)
    else {
      next.delete(c.id)
      if (deck.starter === c.id) update({ ...deck, starter: undefined })
    }
    if (dialog.current?.open) document.getElementById('detailStatus')!.textContent = ''
    if (delta > 0) {
      if (full(c))
        return tip(copyLimit(c, rules) === 0 ? '该卡禁止投入卡组' : '该卡' + label(c) + '，不同版本合并计算')
      const result = inspectDeck(pool, next, rules)
      if (!result.canSave) return tip(result.errors.join('；'))
    }
    mark(true)
    setCards(next)
  }
  function tile(c: Print, index: number, delta: number) {
    const badge = label(c),
      info = c.name + ' · ' + c.id + (badge ? ' · ' + badge : '')
    return (
      <button
        key={c.id + '-' + index}
        type="button"
        className="tile"
        data-card={c.id}
        title={info}
        aria-label={info}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') select(c.id)
        }}
        onClick={() => {
          if (matchMedia('(max-width: 900px), (hover: none)').matches) {
            select(c.id)
            document.getElementById('detailStatus')!.textContent = ''
            dialog.current!.showModal()
            dialog.current!.scrollTop = 0
          } else adjust(c, delta)
        }}
      >
        <img loading="lazy" src={img(c.id)} alt={c.name} />
        {badge && (
          <span className={'limitBadge ' + (copyLimit(c, rules) === 0 ? 'banned' : 'limited')}>{badge}</span>
        )}
      </button>
    )
  }
  function preview(c?: Print) {
    if (!c) return null
    const traits = c.attributes?.join(' · ') || '',
      info = (label(c) ? label(c) + ' · ' : '') + c.id + '　' + c.rarity + ' · ' + types[c.type]
    return (
      <>
        <img src={img(c.id)} alt={c.name} />
        <h2 title={c.name}>{c.name}</h2>
        <small title={info}>{info}</small>
        <div className="cardTraits" title={traits}>
          {traits}
        </div>
        <div className="metrics">
          {[ranges[2], ranges[0], ranges[1]].map(([k, l]) => (
            <span key={k}>
              {l}
              <b>{c[k] ?? '—'}</b>
            </span>
          ))}
        </div>
        <div className="adjust">
          <button
            data-delta="-1"
            aria-label="移除一张"
            disabled={!cards.has(c.id)}
            onClick={() => adjust(c, -1)}
          >
            −
          </button>
          {full(c)
            ? copyLimit(c, rules) === 0
              ? '禁止投入'
              : '已达到投入上限'
            : '已加入 ' + (cards.get(c.id) || 0) + ' 张'}
          <button data-delta="1" aria-label="加入一张" disabled={full(c)} onClick={() => adjust(c, 1)}>
            ＋
          </button>
        </div>
        <p>{c.effect || '无效果文本'}</p>
      </>
    )
  }
  async function save() {
    const name = deck.name.trim()
    if (!name) return tip('请填写卡组名称')
    if (!check.canSave) return alert(ruleMessage(check.errors) + '\n\n请调整后再保存。')
    if (check.errors.length && !confirm(ruleMessage(check.errors) + '\n\n仍要保存为草稿吗？')) return
    setBusy(true)
    try {
      const saved = await request(deck.id ? 'decks/' + deck.id : 'decks', deck.id ? 'PUT' : 'POST', {
        name,
        title: deck.title,
        version: deck.version,
        starter: starter?.id,
        cards: [...cards],
      })
      if (!board.current) return
      update({ ...deck, ...saved, name })
      mark(false)
      if (!deck.id) refresh()
      tip(saved.errors.length ? '已保存为草稿，卡组尚不符合构筑规则' : '已保存到我的卡组列表')
    } catch (e) {
      if (board.current && e instanceof Error) tip(e.message)
    } finally {
      setBusy(false)
    }
  }
  const current = selected ? pool.get(selected) : undefined
  return (
    <>
      <div className="bar" inert={busy}>
        <button data-go={deck.id ? 'list' : 'new'} aria-label="返回">
          <Icon id="back" />
        </button>
        <input
          aria-label="卡组名称"
          id="deckName"
          maxLength={48}
          value={deck.name}
          onChange={(e) => {
            mark(true)
            update({ ...deck, name: e.target.value })
          }}
        />
        <span>{title.name}</span>
        <button
          title={starter?.name ?? '请选择初始参赛卡'}
          onClick={() => starterDialog.current?.showModal()}
        >
          {starter ? '已设置' : '设置'}
        </button>
        <dialog ref={starterDialog} className="startPicker">
          <h2>初始参赛卡</h2>
          {starters.length
            ? starters.map((c) => (
                <button
                  key={c.id}
                  aria-pressed={starter === c}
                  onClick={() => {
                    mark(true)
                    update({ ...deck, starter: c.id })
                    starterDialog.current?.close()
                  }}
                >
                  <img width="80" src={img(c.id)} alt={c.name} />
                  {c.id}
                </button>
              ))
            : '请先加入 2 费及以下成员卡'}
          <form method="dialog">
            <button>关闭</button>
          </form>
        </dialog>
        <button
          id="clearDeck"
          onClick={() => {
            if (cards.size && confirm('清空当前卡组的全部卡片？')) {
              update({ ...deck, starter: undefined })
              setCards(new Map())
              mark(true)
            }
          }}
        >
          清空
        </button>
        <button id="save" className="primary" disabled={busy} onClick={save}>
          <Icon id="save" />
          保存
        </button>
      </div>
      <div className="workspace" inert={busy}>
        <aside id="preview">{preview(current)}</aside>
        <section id="board" ref={board}>
          <div className="row">
            <strong>
              主卡组{' '}
              <span id="total">
                {groups.filter((c) => c.type !== 'Partner').length} / {rules.mainDeck}
              </span>
            </strong>
            <small
              id="status"
              className={check.errors.length ? 'invalid' : ''}
              title={check.errors.join('；')}
            >
              {check.errors.length ? '⚠ 不符合规则' : '符合规则'} · {dirty || !deck.id ? '未保存' : '已保存'}
            </small>
          </div>
          {kinds.map((k) => {
            const rows = groups.filter((c) => c.type === k)
            return (
              <div key={k} className={'zone ' + k}>
                <h2>
                  {types[k]}
                  <span id={'n' + k}>
                    {rows.length}
                    {k === 'Character'
                      ? ' 张'
                      : ' / ' + (k === 'Partner' ? rules.partners : rules.maxRebirth)}
                  </span>
                </h2>
                <div
                  id={k}
                  className="grid"
                  style={
                    {
                      '--steps':
                        k === 'Character' ? Math.min(5, Math.max(0, Math.ceil(rows.length / 7) - 1)) : 0,
                    } as CSSProperties
                  }
                >
                  {rows.length ? rows.map((c, i) => tile(c, i, -1)) : <small>尚未加入{types[k]}</small>}
                </div>
              </div>
            )
          })}
          <p className="instructions">点击卡库中的卡片加入，点击卡组中的卡片移除。</p>
        </section>
        <aside id="library">
          <form
            id="filters"
            onInput={(e) => filter(new FormData(e.currentTarget))}
            onSubmit={(e) => e.preventDefault()}
            onReset={() => {
              tab('Character')
              setPartnerSeries(title.id)
              filter(new FormData())
            }}
          >
            <div className="row">
              <input
                type="search"
                name="query"
                aria-label="编号、名字或特征"
                placeholder="编号、名字或特征"
              />
              <button type="reset">重置</button>
            </div>
            <input
              type="search"
              name="effect"
              aria-label="效果文本"
              placeholder="输入效果文本关键词"
              autoComplete="off"
              spellCheck={false}
            />
            <small id="traitStatus" role="status" hidden={!attribute || !missing}>
              {sync === 'done'
                ? '有 ' + missing + ' 张角色卡缺少特征数据，结果可能不完整。'
                : '正在补充特征数据，先显示本地结果…'}
            </small>
            <details id="advanced">
              <summary>数值与能力筛选</summary>
              {ranges.map(([key, l]) => (
                <div className="range" key={key}>
                  <span>{l}</span>
                  <input
                    type="number"
                    name={key + 'Min'}
                    aria-label={'最低' + l}
                    placeholder="最小"
                    min="0"
                    inputMode="numeric"
                  />
                  –
                  <input
                    type="number"
                    name={key + 'Max'}
                    aria-label={'最高' + l}
                    placeholder="最大"
                    min="0"
                    inputMode="numeric"
                  />
                </div>
              ))}
              {kind === 'Partner' && (
                <select
                  aria-label="伙伴系列"
                  value={partnerSeries}
                  onChange={(e) => setPartnerSeries(e.target.value)}
                >
                  {series.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="traits" style={kind === 'Partner' ? { display: 'none' } : undefined}>
                {Object.entries({
                  normal: '普通',
                  block: '阻挡',
                  cancel: '取消',
                  spark: '闪光',
                }).map(([v, l]) => (
                  <label key={v}>
                    <input type="checkbox" name="trait" value={v} />仅{l}卡
                  </label>
                ))}
              </div>
            </details>
          </form>
          <div id="cardTabs" role="tablist" aria-label="卡片类型">
            {kinds.map((k, i) => (
              <button
                key={k}
                id={'tab-' + k}
                type="button"
                role="tab"
                aria-controls="results"
                data-kind={k}
                aria-selected={kind === k}
                tabIndex={kind === k ? 0 : -1}
                onClick={() => tab(k)}
                onKeyDown={(e) => {
                  const j = (
                    {
                      ArrowLeft: (i + 2) % 3,
                      ArrowRight: (i + 1) % 3,
                      Home: 0,
                      End: 2,
                    } as Record<string, number>
                  )[e.key]
                  if (j !== undefined) {
                    e.preventDefault()
                    document.getElementById('tab-' + kinds[j])!.focus()
                    tab(kinds[j])
                  }
                }}
              >
                {types[k]}
                <span>{filtered.filter((c) => c.type === k).length}</span>
              </button>
            ))}
          </div>
          <div
            ref={results}
            id="results"
            className="grid"
            role="tabpanel"
            tabIndex={0}
            aria-labelledby={'tab-' + kind}
          >
            {matches.length ? matches.map((c, i) => tile(c, i, 1)) : <p>没有匹配的卡片</p>}
          </div>
        </aside>
      </div>
      <dialog id="detail" ref={dialog}>
        <form method="dialog">
          <button className="close" aria-label="关闭">
            ×
          </button>
        </form>
        <div id="detailStatus" role="status" />
        <div id="mobilePreview">{preview(current)}</div>
      </dialog>
    </>
  )
}
