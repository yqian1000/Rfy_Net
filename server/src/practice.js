import { randomUUID } from 'node:crypto'
import { db } from './store.ts'
import { practiceDeck, readBody } from './decks.ts'
import { startMatch, advance, snapshot } from './match.ts'
import { transaction, beginMatch, record } from './archive.ts'
db.exec(
  'CREATE TABLE IF NOT EXISTS practice(uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE, state TEXT NOT NULL) STRICT',
)
export async function practice(req, uid, json) {
  if (!uid) return json(401, { error: '请重新登录' })
  const body = req.method === 'POST' ? await readBody(req) : null
  const row = db.prepare('SELECT state FROM practice WHERE uid=?').get(uid)
  let g = row && JSON.parse(row.state),
    frames = []
  if (req.method === 'POST') {
    try {
      transaction(() => {
        if (body?.start === true) {
          const cards = practiceDeck(uid, body.deck)
          g = startMatch([cards, cards])
          beginMatch(g, uid, null, null)
        } else {
          if (!g || !body) throw Error('对局已改变')
          beginMatch(g, uid, null, null)
          const result = advance(g, 0, body, true)
          g = result.game
          frames = result.frames[0]
          record(g, result.steps, randomUUID())
        }
        db.prepare('INSERT OR REPLACE INTO practice(uid,state) VALUES(?,?)').run(uid, JSON.stringify(g))
      })
    } catch (err) {
      return json(400, { error: err.message })
    }
  } else if (req.method !== 'GET') return json(405, { error: 'method' })
  return json(200, g ? snapshot(g, 0, frames) : null)
}
