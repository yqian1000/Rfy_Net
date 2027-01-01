import { db } from './store.ts'

type Line = { at: number; level: 'info' | 'error'; message: string; code?: string }
const lines: Line[] = []
const rawLog = console.log.bind(console)
const rawError = console.error.bind(console)

db.exec(`CREATE TABLE IF NOT EXISTS room_logs(
  id INTEGER PRIMARY KEY, code TEXT NOT NULL, level TEXT NOT NULL,
  message TEXT NOT NULL, at INTEGER NOT NULL
) STRICT`)

function push(level: Line['level'], args: unknown[], code?: string) {
  const message = args
    .map((item) =>
      item instanceof Error ? item.message : typeof item === 'string' ? item : JSON.stringify(item),
    )
    .join(' ')
    .slice(0, 500)
  lines.push({ at: Date.now(), level, message, code })
  if (lines.length > 300) lines.shift()
}

console.log = (...args: unknown[]) => {
  push('info', args)
  rawLog(...args)
}
console.error = (...args: unknown[]) => {
  push('error', args)
  rawError(...args)
}

export function runtimeLogs() {
  return lines.slice(-120)
}
export function noteRoom(code: string, level: Line['level'], message: string) {
  const text = message.slice(0, 500)
  db.prepare('INSERT INTO room_logs(code,level,message,at) VALUES(?,?,?,?)').run(
    code,
    level,
    text,
    Date.now(),
  )
  push(level, [text], code)
}
export function roomLogs(code: string) {
  return db
    .prepare('SELECT level, message, at FROM room_logs WHERE code=? ORDER BY id DESC LIMIT 80')
    .all(code)
}
