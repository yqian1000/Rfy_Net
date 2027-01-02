import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'

export const token = () => randomBytes(32).toString('base64url')
export const hash = (value: string) => createHash('sha256').update(value).digest('base64url')
export const lifetime = 7 * 24 * 3600
const dir = new URL('../storage/', import.meta.url)
mkdirSync(dir, { recursive: true, mode: 0o700 })
export const demo = process.argv.includes('--local-demo')
if (demo && process.env.NODE_ENV === 'production') throw Error('Demo is disabled in production')
export const db = new DatabaseSync(
  (process.env.NODE_ENV === 'test' && process.env.RFY_TEST_DB) ||
    new URL(demo ? 'demo.sqlite' : 'rfy.sqlite', dir),
)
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
const usersSql = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='users'").get()!
  .sql as string
if (!usersSql.includes("'email'")) {
  const updated = usersSql
    .replace(/^CREATE TABLE users/i, 'CREATE TABLE users_new')
    .replace(/CHECK\(provider IN \([^)]+\)\)/, "CHECK(provider IN ('google','discord','local','email'))")
  if (!updated.includes("'email'") || !updated.includes('TABLE users_new'))
    throw Error('Unknown users schema')
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
  try {
    db.exec(updated)
    db.exec(
      'INSERT INTO users_new SELECT * FROM users; DROP TABLE users; ALTER TABLE users_new RENAME TO users',
    )
    if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('Invalid user references')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  } finally {
    db.exec('PRAGMA foreign_keys=ON')
  }
}
db.exec(`CREATE TABLE IF NOT EXISTS email_credentials (
  uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  salt BLOB NOT NULL,
  scrypt_v1 BLOB NOT NULL
) STRICT`)
db.exec(`CREATE TABLE IF NOT EXISTS verified_email (
 uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE
) STRICT`)
for (const [table, column, ddl] of [
  ['users', 'ban_reason', `ALTER TABLE users ADD COLUMN ban_reason TEXT NOT NULL DEFAULT ''`],
  ['users', 'avatar', `ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''`],
  ['users', 'status', `ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'`],
  ['users', 'rev', `ALTER TABLE users ADD COLUMN rev INTEGER NOT NULL DEFAULT 1`],
  ['users', 'banned_until', `ALTER TABLE users ADD COLUMN banned_until INTEGER NOT NULL DEFAULT 0`],
] as const) {
  const columns = db.prepare('PRAGMA table_info(' + table + ')').all() as {
    name: string
  }[]
  if (!columns.some((c) => c.name === column)) db.exec(ddl)
}

export function credentials(email: string) {
  return db
    .prepare(
      `SELECT uid, salt, scrypt_v1 FROM users JOIN email_credentials USING(uid)
    WHERE provider='email' AND subject=?`,
    )
    .get(email) as { uid: number; salt: Uint8Array; scrypt_v1: Uint8Array } | undefined
}

export function begin(provider: string, browser: string, state: string, verifier: string) {
  db.prepare('INSERT INTO pending VALUES (?,?,?,?,unixepoch()+600)').run(
    hash(state),
    provider,
    hash(browser),
    verifier,
  )
}
export function consume(provider: string, browser: string, state: string) {
  return db
    .prepare(
      `DELETE FROM pending WHERE digest=? AND provider=? AND browser=?
    AND expires>unixepoch() RETURNING verifier`,
    )
    .get(hash(state), provider, hash(browser)) as { verifier: string } | undefined
}
export function logout(session: string) {
  db.prepare('DELETE FROM sessions WHERE digest=?').run(hash(session))
}
db.exec(
  'CREATE TABLE IF NOT EXISTS ban_notices(digest TEXT PRIMARY KEY,uid INTEGER REFERENCES users(uid) ON DELETE CASCADE,expires INTEGER NOT NULL) STRICT',
)
export class BanError extends Error {
  ban: { until: number; reason: string }
  uid: number
  constructor(row: { until: number; reason: string; uid: number }) {
    super('账号已封禁')
    this.ban = { until: row.until, reason: row.reason }
    this.uid = row.uid
  }
}
export function banNotice(session: string) {
  return db
    .prepare(
      "SELECT banned_until AS until,ban_reason AS reason FROM ban_notices JOIN users USING(uid) WHERE digest=? AND expires>unixepoch() AND status='frozen' AND (banned_until=0 OR banned_until>unixepoch())",
    )
    .get(hash(session))
}
export function revokeSessions(uid: number) {
  db.prepare(
    "INSERT OR REPLACE INTO ban_notices SELECT digest,uid,expires FROM sessions JOIN users USING(uid) WHERE uid=? AND status='frozen'",
  ).run(uid)
  db.prepare('DELETE FROM sessions WHERE uid=?').run(uid)
}
export function expireBans() {
  db.prepare(
    `UPDATE users SET status='active', banned_until=0, ban_reason='', rev=rev+1
     WHERE status='frozen' AND banned_until>0 AND banned_until<=unixepoch()`,
  ).run()
}
export function accountOpen(uid: number) {
  expireBans()
  const row = db
    .prepare('SELECT uid,status,banned_until AS until,ban_reason AS reason FROM users WHERE uid=?')
    .get(uid) as { uid: number; status: string; until: number; reason: string } | undefined
  if (row?.status === 'frozen') throw new BanError(row)
}
export function login(provider: string, subject: string, username: string, previous: string) {
  return createSession(previous, () =>
    db
      .prepare(
        `INSERT INTO users(provider,subject,username) VALUES(?,?,?)
    ON CONFLICT(provider,subject) DO UPDATE SET last_login=unixepoch()
    RETURNING uid`,
      )
      .get(provider, subject, username),
  )
}
export function registerEmail(
  email: string,
  salt: Uint8Array,
  digest: Uint8Array,
  previous: string,
  username?: string,
  signIn = true,
) {
  return createSession(previous, () => {
    const account = db
      .prepare(
        `INSERT INTO users(provider,subject,username) VALUES('email',?,?)
      ON CONFLICT(provider,subject) DO NOTHING RETURNING uid`,
      )
      .get(email, '玩家')
    if (!account) return null
    db.prepare('UPDATE users SET username=? WHERE uid=?').run(username ?? '玩家' + account.uid, account.uid)
    db.prepare('INSERT INTO email_credentials VALUES(?,?,?)').run(account.uid, salt, digest)
    return account
  }, signIn)
}
export function loginEmail(uid: number, previous: string) {
  return createSession(previous, () =>
    db
      .prepare(
        `UPDATE users SET last_login=unixepoch()
    WHERE provider='email' AND uid=? RETURNING uid`,
      )
      .get(uid),
  )
}
function createSession(
  previous: string,
  resolveUser: () => Record<string, import('node:sqlite').SQLOutputValue> | null | undefined,
  signIn = true,
) {
  const session = token()
  db.exec('BEGIN IMMEDIATE')
  try {
    const user = resolveUser()
    if (!user) {
      db.exec('ROLLBACK')
      return null
    }
    if (signIn) {
      accountOpen(Number(user.uid))
      logout(previous)
      db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+?)').run(hash(session), user.uid, lifetime)
    }
    db.exec('COMMIT')
    return signIn ? session : ''
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
export function current(session: string) {
  const verified = process.env.RFY_MAIL_KEY && process.env.RFY_MAIL_FROM
    ? "AND (provider!='email' OR uid IN (SELECT uid FROM verified_email))" : ''
  return db
    .prepare(
      `SELECT uid, username, avatar, provider, score, wins, total_matches AS totalMatches,
    deck_count AS deckCount, expires FROM sessions JOIN users USING(uid)
    WHERE digest=? AND expires>unixepoch() AND status='active' ${verified}`,
    )
    .get(hash(session)) as import('@rfy/contracts').Player | undefined
}
db.exec('CREATE TEMP TABLE presence (digest TEXT PRIMARY KEY, seen INTEGER NOT NULL)')
export function heartbeat(session: string, count: boolean) {
  db.prepare('DELETE FROM presence WHERE seen <= unixepoch() - 45').run()
  db.prepare('INSERT OR REPLACE INTO presence VALUES (?, unixepoch())').run(hash(session))
  if (!count) return {}
  return { online: onlineNow() }
}
export function onlineNow() {
  return Number(db.prepare("SELECT count(DISTINCT uid) AS online FROM presence JOIN sessions USING(digest) JOIN users USING(uid) WHERE seen > unixepoch()-45 AND expires > unixepoch() AND status='active'").get()?.online)
}

function purge() {
  db.exec(
    'DELETE FROM ban_notices WHERE expires<=unixepoch(); DELETE FROM pending WHERE expires<=unixepoch(); DELETE FROM sessions WHERE expires<=unixepoch()',
  )
}
purge()
setInterval(purge, 600000).unref()
