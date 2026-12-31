import { db } from './store.ts'
import type { Game } from './game.ts'
import { replay, type Step } from './match.ts'
import { isDeepStrictEqual } from 'node:util'
import { readFileSync } from 'node:fs'
const baseline = JSON.parse(readFileSync(new URL('../rules/baseline.json', import.meta.url), 'utf8'))
db.exec(`
CREATE TABLE IF NOT EXISTS matches(
 id TEXT PRIMARY KEY, room TEXT, a INTEGER NOT NULL,b INTEGER, initial TEXT NOT NULL,
 engine TEXT NOT NULL, versions TEXT NOT NULL, created INTEGER DEFAULT(unixepoch())
) STRICT;
CREATE TABLE IF NOT EXISTS match_commands(
 id TEXT NOT NULL REFERENCES matches(id),seq INTEGER NOT NULL, seat INTEGER NOT NULL,
 request TEXT NOT NULL, payload TEXT NOT NULL, steps TEXT NOT NULL, at INTEGER DEFAULT(unixepoch()),
 PRIMARY KEY(id,seq), UNIQUE(id,seat,request)
) STRICT;
CREATE TABLE IF NOT EXISTS archives(
 id TEXT PRIMARY KEY REFERENCES matches(id), final TEXT NOT NULL, ended INTEGER DEFAULT(unixepoch())
) STRICT;`)
export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
export function beginMatch(game: Game, a: number, b: number | null, room: string | null) {
  db.prepare(
    'INSERT OR IGNORE INTO matches(id,room,a,b,initial,engine,versions) VALUES(?,?,?,?,?,?,?)',
  ).run(game.id!, room, a, b, JSON.stringify(game), 'rfy-1', JSON.stringify(baseline))
}
export function recorded(id: string, seat: number, request: string) {
  return db
    .prepare('SELECT payload FROM match_commands WHERE id=? AND seat=? AND request=?')
    .get(id, seat, request)
}
export function record(game: Game, steps: Step[], request: string) {
  const first = steps[0]
  db.prepare('INSERT INTO match_commands(id,seq,seat,request,payload,steps) VALUES(?,?,?,?,?,?)').run(
    game.id!,
    first.version,
    first.seat,
    request,
    JSON.stringify(first.command),
    JSON.stringify(steps),
  )
  if (game.result) {
    const { initial, actions } = history(game.id!)
    const verified = JSON.parse(JSON.stringify(replay(initial, actions)))
    const final = JSON.stringify(game)
    if (!isDeepStrictEqual(verified, JSON.parse(final))) throw Error('对局重放校验失败')
    db.prepare('INSERT INTO archives(id,final) VALUES(?,?)').run(game.id!, final)
  }
}
export function history(id: string) {
  const row = db.prepare('SELECT initial FROM matches WHERE id=?').get(id)
  if (!row) throw Error('未找到对局')
  const actions: Step[] = db
    .prepare('SELECT steps FROM match_commands WHERE id=? ORDER BY seq')
    .all(id)
    .flatMap((r) => JSON.parse(String(r.steps)))
  return { initial: JSON.parse(String(row.initial)) as Game, actions }
}
