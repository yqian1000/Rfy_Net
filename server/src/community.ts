import { db, hash, onlineNow, token } from './store.ts'
import { advance, snapshot } from './match.ts'
import { history } from './archive.ts'

db.exec(`
CREATE TABLE IF NOT EXISTS site_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), announcement TEXT NOT NULL, version TEXT NOT NULL
) STRICT;
INSERT OR IGNORE INTO site_settings VALUES(1,'','Alpha 0.1');
CREATE TABLE IF NOT EXISTS support_requests (
 id INTEGER PRIMARY KEY, uid INTEGER REFERENCES users(uid) ON DELETE SET NULL,
 kind TEXT NOT NULL, contact TEXT NOT NULL, body TEXT NOT NULL,
 context TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', reply TEXT NOT NULL DEFAULT '',
 created INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE TABLE IF NOT EXISTS support_receipts(
 digest TEXT PRIMARY KEY, id INTEGER NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE
) STRICT;`)

export function siteSettings() {
  return db.prepare('SELECT announcement,version FROM site_settings WHERE id=1').get()
}

export function siteStatus() {
  return {
    ...siteSettings(),
    online: onlineNow(),
    rooms: Number(db.prepare("SELECT count(*) AS total FROM rooms WHERE phase IN ('waiting','playing')").get()?.total),
  }
}

export function supportRequest(input: Record<string, unknown> | null, uid?: number) {
  const kind = input?.kind
  const body = typeof input?.body === 'string' ? input.body.trim() : ''
  const contact = typeof input?.contact === 'string' ? input.contact.trim() : ''
  if (!body || body.length > 2000 || contact.length > 254) return null
  if (kind === 'appeal' ? !contact || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) :
    !uid || (kind !== 'feedback' && kind !== 'report')) return null
  const context = { siteVersion: siteSettings()?.version }
  if (input?.matchId !== undefined || kind === 'report') {
    const id = input?.matchId
    if (!uid || typeof id !== 'string' || id.length > 100 || !Number.isSafeInteger(input?.version)) return null
    const match = db.prepare('SELECT a,b FROM matches WHERE id=? AND (a=? OR b=?)').get(id, uid, uid)
    if (!match || (kind === 'report' && match.b === null)) return null
    const { initial, actions } = history(id)
    let game = initial
    let sequence = 0
    for (const step of actions) {
      if (game.version >= Number(input?.version)) break
      game = advance(game, step.seat, step.command, false).game
      sequence++
    }
    if (game.version !== input?.version) return null
    const view = snapshot(game, match.a === uid ? 0 : 1)
    const cards = Object.keys(view.details)
    Object.assign(context, { matchId: id, version: game.version, turn: view.turn, sequence, cards })
  }
  const receipt = token()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = db.prepare('INSERT INTO support_requests(uid,kind,contact,body,context) VALUES(?,?,?,?,?)')
      .run(uid ?? null, String(kind), contact, body, JSON.stringify(context))
    const id = Number(result.lastInsertRowid)
    db.prepare('INSERT INTO support_receipts VALUES(?,?)').run(hash(receipt), id)
    db.exec('COMMIT')
    return { id, receipt }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function supportStatus(receipt: string) {
  return db.prepare('SELECT id,status,reply FROM support_requests JOIN support_receipts USING(id) WHERE digest=?')
    .get(hash(receipt))
}
