// Match compact, width-normalized text. Store kana entries in hiragana.
const blocked = [
  '傻逼',
  '傻比',
  '煞笔',
  '傻屄',
  '草泥马',
  '操你',
  '艹你',
  '你妈',
  '你媽',
  '他妈的',
  '他媽的',
  '妈的',
  '狗日的',
  '贱人',
  '賤人',
  '混蛋',
  '王八蛋',
  '去死',
  '色情',
  '约炮',
  '赌博',
  '賭博',
  '管理员',
  '管理員',
  '官方客服',
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'cunt',
  'nigger',
  'nigga',
  'faggot',
  'porn',
  'dickhead',
  'admin',
  'ばか',
  '馬鹿',
  'あほ',
  '阿呆',
  'くそ',
  '糞',
  '死ね',
  'しね',
  '消えろ',
  '殺す',
  'ころす',
  'まんこ',
  'ちんこ',
  'おっぱい',
  'えろ動画',
  '運営公式',
]
export function nickname(value: unknown) {
  if (typeof value !== 'string') return null
  const name = value.normalize('NFKC').trim()
  if (!/^[\p{L}\p{N} _·.-]{1,16}$/u.test(name)) return null
  const key = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96))
  return key && !blocked.some((word) => key.includes(word)) ? name : null
}
