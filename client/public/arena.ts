import images from './card-images.ts'

import { api } from './api.ts'
const $ = (id: string) => document.getElementById(id)!
export const esc = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
const missingArt = '/back-sky-reference.png'
export type CardWidth = 180 | 360 | 720
export const cardImage = (id: string, width: CardWidth = 360) => {
  const key = id.replace(/^V\u03b1\//, 'Va/')
  if (!Object.hasOwn(images, key)) return
  return images[key].replace(/^\/cards\/360\//, '/cards/' + width + '/')
}
export const art = (id: string, alt = '', lazy = true, width: CardWidth = 360) => {
  const src = cardImage(id, width) || missingArt
  return `<img decoding="async" ${lazy ? 'loading="lazy"' : ''} src="${esc(src)}" alt="${esc(alt)}">`
}

export const paths = {
  home: 'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  cards: 'M7 5h13v16H7z M4 17 2 4l13-2',
  plus: 'M12 4v16M4 12h16',
  back: 'M20 12H4m7-7-7 7 7 7',
  fight: 'M3 3l5 1 12 12-4 4L4 8zM13 21l8-8M3 21l6-6M16 9l5-5M3 13l8 8',
  rank: 'M12 2l9 4v6q-1 6-9 10-8-4-9-10V6zM8 12l3 3 5-6',
  people: 'M3 21v-3a6 6 0 0 1 12 0v3M9 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8M16 5q6 3 0 7m1 2q5 1 4 7',
  list: 'M4 5h16M4 12h16M4 19h16',
  save: 'M4 3h13l4 4v14H3V3zM8 3v6h8V3M8 21v-7h8v7',
}
let toastTimer: ReturnType<typeof setTimeout>
export function ruleMessage(errors: string[]) {
  return '卡组不符合构筑规则\n\n' + errors.map((error) => '• ' + error).join('\n')
}
let guard: { errors: string[]; dirty: boolean } | undefined
export function guardEditor(errors: string[], dirty: boolean) {
  guard = { errors, dirty }
  return () => {
    guard = undefined
  }
}
export function canLeave() {
  if (!guard) return true
  const { errors, dirty } = guard
  if (!dirty && !errors.length) return true
  return confirm(
    (errors.length ? ruleMessage(errors) + '\n\n' : '') +
      (dirty ? '离开将丢失未保存的修改。' : '') +
      '确定离开编辑器？',
  )
}
export function tip(text: string) {
  const detail = $('detail') as HTMLDialogElement | null
  if (detail?.open) {
    $('detailStatus').textContent = text
    return
  }
  $('toast').textContent = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    if ($('toast')) $('toast').textContent = ''
  }, 2800)
}
export async function request(path: string, method = 'GET', data?: unknown, signal?: AbortSignal) {
  const res = await api(
    '/api/' + path,
    method,
    data,
    path === 'decks/import' ? AbortSignal.timeout(10000) : signal,
  )
  if (res.status === 401) {
    location.reload()
    throw Error('请重新登录')
  }
  const result = await res.json()
  if (!res.ok) throw Error(result.error || '请求未完成')
  return result
}
window.addEventListener('beforeunload', (e) => {
  if (guard?.dirty || guard?.errors.length) {
    e.preventDefault()
    e.returnValue = ''
  }
})
// Each row is ordered centre, left, right. Keep the three cards together.
const showcaseGroups = [
  ['RE/PR-0003', 'RE/PR-0004', 'RE/PR-0005'],
  ['RE/PR-0006', 'RE/PR-0007', 'RE/PR-0008'],
  ['RE/PR-0009', 'RE/PR-0010', 'RE/PR-0011'],
  ['RE/PR-0012', 'RE/PR-0013', 'RE/PR-0014'],
  ['RE/004E-P001', 'RE/004E-P002', 'RE/004E-P003'],
  ['RE/004E-P004', 'RE/004E-P005', 'RE/004E-P006'],
  ['RE/004E-P007', 'RE/004E-P008', 'RE/004E-P009'],
  ['RE/004E-P010', 'RE/004E-P011', 'RE/004E-P012'],
  ['RE/PR-0044', 'RE/PR-0045', 'RE/PR-0046'],
  ['RE/PR-0047', 'RE/PR-0048', 'RE/PR-0049'],
  ['RE/PR-0050', 'RE/PR-0051', 'RE/PR-0052'],
  ['RE/PR-0053', 'RE/PR-0054', 'RE/PR-0055'],
  ['RE/PR-0059', 'RE/PR-0060', 'RE/PR-0061'],
  ['RE/PR-0062', 'RE/PR-0063', 'RE/PR-0064'],
  ['RE/PR-0065', 'RE/PR-0066', 'RE/PR-0067'],
  ['RE/PR-0068', 'RE/PR-0069', 'RE/PR-0070'],
]
// One-based row numbers in showcaseGroups. Other rows stay available for later.
const activeShowcaseRows = [1, 2, 3, 4]
const activeShowcaseGroups = activeShowcaseRows.map((row) => showcaseGroups[row - 1])
let lastShowcase: string[]
export function nextShowcase() {
  const choices = activeShowcaseGroups.filter(
    (group) => group !== lastShowcase || activeShowcaseGroups.length === 1,
  )
  lastShowcase = choices[Math.floor(Math.random() * choices.length)]
  return lastShowcase
}
