import { createClient, type Client } from "@libsql/client";

// Server only. One small SQLite database, on Turso in production and a plain file while developing.

const SCHEMA = [
  // One row per restaurant.
  `CREATE TABLE IF NOT EXISTS venues (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    recovery TEXT,
    created_at INTEGER NOT NULL
  )`,
  // Tills, tablets and phones that belong to a restaurant. Only a hash of each one's key is kept.
  `CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    venue TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL,
    removed_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS devices_venue ON devices (venue)`,
  // Everything that happened, in order. Never changed. The oldest end goes after a month, once it is in the snapshot.
  `CREATE TABLE IF NOT EXISTS ops (
    venue TEXT NOT NULL,
    seq INTEGER NOT NULL,
    id TEXT NOT NULL,
    device TEXT NOT NULL,
    at INTEGER NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (venue, seq)
  ) WITHOUT ROWID`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ops_once ON ops (venue, id)`,
  // Where everything stood after a given action, so nothing has to be replayed from the first day.
  `CREATE TABLE IF NOT EXISTS snapshots (
    venue TEXT PRIMARY KEY,
    seq INTEGER NOT NULL,
    version INTEGER NOT NULL,
    body BLOB NOT NULL
  )`,
  // Trading days older than two weeks, with their orders.
  `CREATE TABLE IF NOT EXISTS filed_days (
    venue TEXT NOT NULL,
    id TEXT NOT NULL,
    number INTEGER NOT NULL,
    opened_at INTEGER NOT NULL,
    body BLOB NOT NULL,
    PRIMARY KEY (venue, id)
  )`,
  `CREATE TABLE IF NOT EXISTS codes (
    code TEXT PRIMARY KEY,
    venue TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    until INTEGER NOT NULL
  )`,
];

let ready: Promise<Client> | null = null;

export function hasDb(): boolean {
  return !!process.env.TURSO_DATABASE_URL?.trim();
}

export function db(): Promise<Client> {
  ready ??= open().catch((e) => {
    ready = null; // try again on the next request
    throw e;
  });
  return ready;
}

async function open(): Promise<Client> {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  if (!url) throw new Error("No database is set up.");
  // Plain HTTPS rather than a socket: functions here come and go, and a socket would be left hanging.
  const client = createClient({ url: url.replace(/^libsql:/, "https:"), authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined });
  if (url.startsWith("file:")) {
    await client.execute("PRAGMA journal_mode = WAL");
    await client.execute("PRAGMA busy_timeout = 5000");
  }
  await client.batch(SCHEMA, "write");
  return client;
}

/** Has `key` been used `max` times already in this stretch of time? Asking does not count as a use. */
export async function usedUp(key: string, max: number): Promise<boolean> {
  const r = await (await db()).execute({ sql: "SELECT 1 FROM limits WHERE key = ? AND until > ? AND count >= ?", args: [key, Date.now(), max] });
  return r.rows.length > 0;
}

/** Counts a use of `key` and says whether it is still within `max` for this stretch of time. */
export async function allow(key: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const client = await db();
  const [, r] = await client.batch(
    [
      // The keys hold internet addresses, which are not kept once they have served their purpose.
      { sql: "DELETE FROM limits WHERE until < ?", args: [now] },
      {
        sql: `INSERT INTO limits (key, count, until) VALUES (:key, 1, :until)
              ON CONFLICT (key) DO UPDATE SET
                count = CASE WHEN until <= :now THEN 1 ELSE count + 1 END,
                until = CASE WHEN until <= :now THEN :until ELSE until END
              RETURNING count`,
        args: { key, now, until: now + windowMs },
      },
    ],
    "write",
  );
  return Number(r.rows[0].count) <= max;
}
