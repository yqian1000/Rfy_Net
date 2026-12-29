import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'

export const token = () => randomBytes(32).toString('base64url')
export const hash = value => createHash('sha256').update(value).digest('base64url')
export const lifetime = 7 * 24 * 3600
const dir = new URL('../storage/', import.meta.url)
mkdirSync(dir, { recursive: true, mode: 0o700 })
export const demo = process.argv.includes('--local-demo')
if (demo && process.env.NODE_ENV === 'production') throw Error('Demo is disabled in production')
export const db = new DatabaseSync(new URL(demo ? 'demo.sqlite' : 'rfy.sqlite', dir))
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS users (
    uid INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL CHECK(provider IN ('google','discord','local','email')),
    subject TEXT NOT NULL,
    username TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    total_matches INTEGER NOT NULL DEFAULT 0,
    deck_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_login INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(provider, subject)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY,
    uid INTEGER NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
  CREATE TABLE IF NOT EXISTS pending (
    digest TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    browser TEXT NOT NULL,
    verifier TEXT NOT NULL,
    expires INTEGER NOT NULL
  ) STRICT;
`)

// Existing databases have a CHECK constraint that predates email sign-in.
const usersSql = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='users'").get().sql
if (!usersSql.includes("'email'")) {
  const updated = usersSql.replace(/^CREATE TABLE users/i, 'CREATE TABLE users_new')
    .replace(/CHECK\(provider IN \([^)]+\)\)/, "CHECK(provider IN ('google','discord','local','email'))")
  if (!updated.includes("'email'") || !updated.includes('TABLE users_new')) throw Error('Unknown users schema')
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
  try {
    db.exec(updated)
    db.exec('INSERT INTO users_new SELECT * FROM users; DROP TABLE users; ALTER TABLE users_new RENAME TO users')
    if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('Invalid user references')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  } finally { db.exec('PRAGMA foreign_keys=ON') }
}
db.exec(`CREATE TABLE IF NOT EXISTS email_credentials (
  uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  salt BLOB NOT NULL,
  scrypt_v1 BLOB NOT NULL
) STRICT`)

export function credentials(email) {
  return db.prepare(`SELECT uid, salt, scrypt_v1 FROM users JOIN email_credentials USING(uid)
    WHERE provider='email' AND subject=?`).get(email)
}

export function begin(provider, browser, state, verifier) {
  db.prepare('INSERT INTO pending VALUES (?,?,?,?,unixepoch()+600)')
    .run(hash(state), provider, hash(browser), verifier)
}
export function consume(provider, browser, state) {
  return db.prepare(`DELETE FROM pending WHERE digest=? AND provider=? AND browser=?
    AND expires>unixepoch() RETURNING verifier`).get(hash(state), provider, hash(browser))
}
export function logout(session) {
  db.prepare('DELETE FROM sessions WHERE digest=?').run(hash(session))
}
export function login(provider, subject, username, previous) {
  return createSession(previous, () => db.prepare(`INSERT INTO users(provider,subject,username) VALUES(?,?,?)
    ON CONFLICT(provider,subject) DO UPDATE SET last_login=unixepoch(), username=excluded.username
    RETURNING uid`).get(provider, subject, username))
}
export function registerEmail(email, salt, digest, previous) {
  return createSession(previous, () => {
    const account = db.prepare(`INSERT INTO users(provider,subject,username) VALUES('email',?,?)
      ON CONFLICT(provider,subject) DO NOTHING RETURNING uid`).get(email, '玩家')
    if (!account) return null
    db.prepare('UPDATE users SET username=? WHERE uid=?').run('玩家' + account.uid, account.uid)
    db.prepare('INSERT INTO email_credentials VALUES(?,?,?)').run(account.uid, salt, digest)
    return account
  })
}
export function loginEmail(uid, previous) {
  return createSession(previous, () => db.prepare(`UPDATE users SET last_login=unixepoch()
    WHERE provider='email' AND uid=? RETURNING uid`).get(uid))
}
function createSession(previous, resolveUser) {
  const session = token()
  db.exec('BEGIN IMMEDIATE')
  try {
    const user = resolveUser()
    if (!user) {
      db.exec('ROLLBACK')
      return null
    }
    logout(previous)
    db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+?)').run(hash(session), user.uid, lifetime)
    db.exec('COMMIT')
    return session
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
export function current(session) {
  return db.prepare(`SELECT uid, username, provider, score, wins, total_matches AS totalMatches,
    deck_count AS deckCount, expires FROM sessions JOIN users USING(uid)
    WHERE digest=? AND expires>unixepoch()`).get(hash(session))
}
function purge() {
  db.exec('DELETE FROM pending WHERE expires<=unixepoch(); DELETE FROM sessions WHERE expires<=unixepoch()')
}
purge()
setInterval(purge, 600000).unref()
