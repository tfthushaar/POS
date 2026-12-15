import { createHash, randomBytes, randomInt } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { after } from "next/server";
import { DATA_VERSION, migrate } from "../migrate";
import { DEMO, DEMO_LINKED_MS } from "../mode";
import { apply, isRule, type Op } from "../rules";
import type { Day, Order, PosData } from "../types";
import { db } from "./db";

// Server only: a restaurant's shared data. The server does not decide what an action means. It puts
// actions in one order, hands that order to every device, and keeps its own copy by running the same rules.

/* ---------- secrets ---------- */

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const secret = (bytes = 24) => randomBytes(bytes).toString("base64url");

/** Letters and digits that are not mistaken for each other when read out or written down. */
const CLEAR = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const spell = (n: number) => Array.from({ length: n }, () => CLEAR[randomInt(CLEAR.length)]).join("");

/* ---------- devices ---------- */

const COOKIE = "pos_device";

export interface Seat {
  venue: string;
  device: string;
}

function cookieOf(req: Request): string | null {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get("cookie") ?? "");
  return m ? m[1] : null;
}

/** The key travels in a cookie no script can read, and only to this site. */
export function cookieFor(req: Request, token: string | null): string {
  const secure = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol).startsWith("https");
  return `${COOKIE}=${token ?? ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 400 * 86400 : 0}${secure ? "; Secure" : ""}`;
}

// Looked up once a minute at most, so listening devices do not ask the database who they are every time.
const seats = new Map<string, { seat: Seat | null; until: number }>();

export async function seatOf(req: Request): Promise<Seat | null> {
  const token = cookieOf(req);
  if (!token) return null;
  const key = hash(token);
  const known = seats.get(key);
  if (known && known.until > Date.now()) return known.seat;
  const client = await db();
  // A demo restaurant stops after a day, for every device on it.
  const r = await client.execute({
    sql: "SELECT d.id, d.venue, d.seen_at FROM devices d JOIN venues v ON v.id = d.venue WHERE d.token = ? AND d.removed_at IS NULL AND v.created_at >= ?",
    args: [key, DEMO ? Date.now() - DEMO_LINKED_MS : 0],
  });
  const row = r.rows[0];
  const seat = row ? { venue: String(row.venue), device: String(row.id) } : null;
  if (seats.size > 2000) seats.clear();
  seats.set(key, { seat, until: Date.now() + (seat ? 60_000 : 5_000) });
  if (row && Date.now() - Number(row.seen_at) > 10 * 60_000) {
    await client.execute({ sql: "UPDATE devices SET seen_at = ? WHERE id = ?", args: [Date.now(), String(row.id)] });
  }
  return seat;
}

async function addDevice(venue: string, name: string): Promise<{ device: string; token: string }> {
  const token = secret();
  const device = secret(9);
  const now = Date.now();
  const client = await db();
  // "Chrome on iPad", then "Chrome on iPad 2", so they can be told apart before anyone names them.
  const base = name.slice(0, 50) || "Device";
  const there = await client.execute({ sql: "SELECT name FROM devices WHERE venue = ? AND removed_at IS NULL", args: [venue] });
  const taken = new Set(there.rows.map((r) => String(r.name)));
  let called = base;
  for (let i = 2; taken.has(called); i++) called = `${base} ${i}`;
  await client.execute({
    sql: "INSERT INTO devices (id, venue, token, name, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?)",
    args: [device, venue, hash(token), called, now, now],
  });
  return { device, token };
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: number;
  seenAt: number;
  me: boolean;
}

export async function devicesOf(seat: Seat): Promise<DeviceInfo[]> {
  const r = await (await db()).execute({ sql: "SELECT id, name, created_at, seen_at FROM devices WHERE venue = ? AND removed_at IS NULL ORDER BY created_at", args: [seat.venue] });
  return r.rows.map((d) => ({ id: String(d.id), name: String(d.name), createdAt: Number(d.created_at), seenAt: Number(d.seen_at), me: d.id === seat.device }));
}

export async function renameDevice(seat: Seat, device: string, name: string) {
  await (await db()).execute({ sql: "UPDATE devices SET name = ? WHERE venue = ? AND id = ?", args: [name.slice(0, 60), seat.venue, device] });
}

export async function removeDevice(seat: Seat, device: string) {
  await (await db()).execute({ sql: "UPDATE devices SET removed_at = ? WHERE venue = ? AND id = ?", args: [Date.now(), seat.venue, device] });
  for (const [k, v] of seats) if (v.seat?.device === device) seats.delete(k);
  removed.add(device);
  for (const go of [...room(seat.venue).waiting]) go(); // it may be listening right now; it is told at once
}

/** Taken out through this server. Any other server finds out when it next checks the device, within a minute. */
const removed = new Set<string>();

/* ---------- starting and joining ---------- */

export async function createVenue(name: string, data: PosData, version: number, deviceName: string) {
  const venue = spell(8).toLowerCase();
  const recovery = [spell(4), spell(4), spell(4), spell(4)].join("-");
  const now = Date.now();
  const client = await db();
  if (DEMO) await clearDemos();
  await client.batch(
    [
      { sql: "INSERT INTO venues (id, name, recovery, created_at) VALUES (?, ?, ?, ?)", args: [venue, name.slice(0, 80), hash(recovery), now] },
      { sql: "INSERT INTO snapshots (venue, seq, version, body) VALUES (?, 0, ?, ?)", args: [venue, DATA_VERSION, pack(migrate(data, version))] },
    ],
    "write",
  );
  return { venue, recovery, ...(await addDevice(venue, deviceName)) };
}

/** On the public demo only: yesterday's demo restaurants are cleared away. */
export async function clearDemos() {
  const client = await db();
  const old = await client.execute({ sql: "SELECT id FROM venues WHERE created_at < ? LIMIT 20", args: [Date.now() - DEMO_LINKED_MS] });
  for (const { id } of old.rows) {
    const venue = String(id);
    await client.batch(
      ["ops", "snapshots", "filed_days", "codes", "devices"].map((t) => ({ sql: `DELETE FROM ${t} WHERE venue = ?`, args: [venue] })).concat({ sql: "DELETE FROM venues WHERE id = ?", args: [venue] }),
      "write",
    );
    standings.delete(venue);
    saved.delete(venue);
  }
}

const CODE_MS = 10 * 60_000;

/** Six digits that let another device join for the next ten minutes. */
export async function makeCode(seat: Seat): Promise<{ code: string; until: number }> {
  const client = await db();
  const now = Date.now();
  await client.execute({ sql: "DELETE FROM codes WHERE expires_at < ? OR venue = ?", args: [now, seat.venue] });
  for (let tries = 0; tries < 5; tries++) {
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const r = await client.execute({ sql: "INSERT OR IGNORE INTO codes (code, venue, expires_at) VALUES (?, ?, ?)", args: [hash(code), seat.venue, now + CODE_MS] });
    if (r.rowsAffected) return { code, until: now + CODE_MS };
  }
  throw new Error("No code could be made.");
}

/** Joins with a six-digit code, or with the long recovery code kept from when the restaurant was set up. */
export async function joinVenue(code: string, deviceName: string): Promise<{ venue: string; device: string; token: string } | null> {
  const client = await db();
  const digits = code.replace(/\D/g, "");
  const words = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const found =
    words.length === 16
      ? await client.execute({ sql: "SELECT id AS venue FROM venues WHERE recovery = ?", args: [hash((words.match(/.{4}/g) ?? []).join("-"))] })
      : await client.execute({ sql: "SELECT venue FROM codes WHERE code = ? AND expires_at > ?", args: [hash(digits), Date.now()] });
  const venue = found.rows[0]?.venue;
  return venue ? { venue: String(venue), ...(await addDevice(String(venue), deviceName)) } : null;
}

/** Is this the restaurant's recovery code? Lets the only manager back in after forgetting their PIN. */
export async function isRecovery(seat: Seat, code: string): Promise<boolean> {
  const words = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const r = await (await db()).execute({ sql: "SELECT 1 FROM venues WHERE id = ? AND recovery = ?", args: [seat.venue, hash((words.match(/.{4}/g) ?? []).join("-"))] });
  return r.rows.length > 0;
}

/** A new recovery code. The old one stops working. */
export async function newRecovery(seat: Seat): Promise<string> {
  const recovery = [spell(4), spell(4), spell(4), spell(4)].join("-");
  await (await db()).execute({ sql: "UPDATE venues SET recovery = ? WHERE id = ?", args: [hash(recovery), seat.venue] });
  return recovery;
}

/* ---------- the list of actions ---------- */

const MAX_OP = 400_000;

/** Checks the shape of what a device sent. Returns null for anything that is not an action. */
export function readOp(raw: unknown): Op | null {
  const o = raw as Partial<Op> | null;
  if (!o || typeof o.id !== "string" || !/^[\w-]{6,40}$/.test(o.id) || !isRule(o.kind) || !Array.isArray(o.args) || typeof o.at !== "number") return null;
  const now = Date.now();
  // A device that was offline may send yesterday's sale. One that claims to be in the future has a wrong clock.
  const at = Number.isFinite(o.at) && o.at > 0 && o.at < now + 60_000 ? Math.round(o.at) : now;
  const op: Op = { id: o.id, at, kind: o.kind, args: o.args };
  return JSON.stringify(op).length <= MAX_OP ? op : null;
}

/** Adds actions to the end of the list. One that is already there is not added twice. Returns each one's place. */
export async function append(venue: string, device: string, ops: Op[]): Promise<Record<string, number>> {
  const client = await db();
  const results = await client.batch(
    [
      ...ops.map((op) => ({
        sql: `INSERT INTO ops (venue, seq, id, device, at, body)
              SELECT :venue, COALESCE((SELECT MAX(seq) FROM ops WHERE venue = :venue), 0) + 1, :id, :device, :at, :body
              WHERE NOT EXISTS (SELECT 1 FROM ops WHERE venue = :venue AND id = :id)`,
        args: { venue, id: op.id, device, at: op.at, body: JSON.stringify(op) },
      })),
      { sql: `SELECT id, seq FROM ops WHERE venue = ? AND id IN (${ops.map(() => "?").join(",")})`, args: [venue, ...ops.map((o) => o.id)] },
    ],
    "write",
  );
  const places: Record<string, number> = {};
  for (const r of results[results.length - 1].rows) places[String(r.id)] = Number(r.seq);
  wake(venue, Math.max(0, ...Object.values(places)));
  return places;
}

const PAGE = 500;

export async function opsSince(venue: string, since: number): Promise<{ seq: number; op: Op }[]> {
  const r = await (await db()).execute({ sql: `SELECT seq, body FROM ops WHERE venue = ? AND seq > ? ORDER BY seq LIMIT ${PAGE}`, args: [venue, since] });
  return r.rows.map((x) => ({ seq: Number(x.seq), op: JSON.parse(String(x.body)) as Op }));
}

/* ---------- waiting for the next action ---------- */

interface Room {
  seq: number;
  checked: number;
  asking: Promise<number> | null;
  waiting: Set<() => void>;
}

const rooms = new Map<string, Room>();

function room(venue: string): Room {
  let r = rooms.get(venue);
  if (!r) rooms.set(venue, (r = { seq: 0, checked: 0, asking: null, waiting: new Set() }));
  return r;
}

/** Tells everyone listening on this server at once. Other servers notice within half a second. */
function wake(venue: string, seq: number) {
  const r = room(venue);
  r.seq = Math.max(r.seq, seq);
  r.checked = Date.now();
  for (const go of [...r.waiting]) go();
}

const LOOK_EVERY = 500;

/** The newest place in the list. Everyone listening to the same restaurant shares one look at the database. */
async function newest(venue: string): Promise<number> {
  const r = room(venue);
  if (Date.now() - r.checked < LOOK_EVERY - 50) return r.seq;
  r.asking ??= (async () => {
    try {
      const x = await (await db()).execute({ sql: "SELECT MAX(seq) AS seq FROM ops WHERE venue = ?", args: [venue] });
      r.seq = Math.max(r.seq, Number(x.rows[0].seq ?? 0));
      r.checked = Date.now();
      return r.seq;
    } finally {
      r.asking = null;
    }
  })();
  return r.asking;
}

/** Returns true as soon as something comes after `since`, or false when the time is up. */
export async function waitFor(venue: string, since: number, ms: number, signal: AbortSignal, device = ""): Promise<boolean> {
  const until = Date.now() + ms;
  const r = room(venue);
  while (!signal.aborted && !removed.has(device)) {
    if ((await newest(venue)) > since) return true;
    const left = until - Date.now();
    if (left <= 0) break;
    await new Promise<void>((go) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        r.waiting.delete(done);
        go();
      };
      const timer = setTimeout(done, Math.min(LOOK_EVERY, left));
      signal.addEventListener("abort", done);
      r.waiting.add(done);
    });
  }
  if (!r.waiting.size && rooms.size > 500) rooms.delete(venue);
  return false;
}

/* ---------- where everything stands ---------- */

const pack = (v: unknown) => gzipSync(JSON.stringify(v));
const unpack = <T>(b: unknown): T => JSON.parse(gunzipSync(Buffer.from(b as ArrayBuffer)).toString("utf8")) as T;

export interface FiledDay {
  day: Day;
  orders: Order[];
}

export interface Standing {
  seq: number;
  data: PosData;
  /** Days that have dropped out of the live data and are not stored in the files yet. */
  gone: FiledDay[];
}

/** A bill from weeks ago is kept for the books. Who the guest was is not part of that. */
const withoutGuest = (o: Order): Order => ({ ...o, customer: { name: "", phone: "", address: "" }, guestId: null, allergy: "", note: "" });

const standings = new Map<string, Standing>();
const SNAPSHOT_EVERY = 200;
const saved = new Map<string, number>(); // place of the newest snapshot known to be stored

async function loadSnapshot(venue: string): Promise<Standing | null> {
  const r = await (await db()).execute({ sql: "SELECT seq, version, body FROM snapshots WHERE venue = ?", args: [venue] });
  const row = r.rows[0];
  if (!row) return null;
  saved.set(venue, Number(row.seq));
  return { seq: Number(row.seq), data: migrate(unpack<PosData>(row.body), Number(row.version)), gone: [] };
}

/** The restaurant's data as of the newest action. */
export async function standing(venue: string): Promise<Standing | null> {
  let at: Standing | null = standings.get(venue) ?? (await loadSnapshot(venue));
  if (!at) return null;
  for (;;) {
    const next = await opsSince(venue, at.seq);
    let data: PosData = at.data;
    const gone: FiledDay[] = [...at.gone];
    for (const { op } of next) {
      const before = data;
      data = apply(before, op).state;
      if (op.kind !== "openDay") continue;
      const live = new Set(data.days.map((d) => d.id));
      for (const day of before.days) if (!live.has(day.id)) gone.push({ day, orders: before.orders.filter((o) => o.dayId === day.id).map(withoutGuest) });
    }
    if (next.length) at = { seq: next[next.length - 1].seq, data, gone };
    if (next.length < PAGE) break;
  }
  const known = standings.get(venue);
  if (!known || known.seq < at.seq) {
    if (standings.size > 100) standings.clear();
    standings.set(venue, at);
  }
  if (at.seq - (saved.get(venue) ?? 0) >= SNAPSHOT_EVERY) {
    const now = at;
    saved.set(venue, now.seq);
    after(() => storeSnapshot(venue, now).catch(() => saved.delete(venue)));
  }
  return at;
}

/** Actions this old are already part of the snapshot, and no device still needs them one by one. */
const KEEP_OPS_MS = 30 * 86400_000;
const KEEP_OPS = 2000;

/**
 * Stores where everything stands. Days that have dropped out of the live data since the last snapshot are
 * filed in the same step, so there is never a moment when a day is in neither place.
 */
export async function storeSnapshot(venue: string, now: Standing) {
  const filing = [...now.gone];
  await (await db()).batch(
    [
      ...filing.map((f) => ({
        sql: "INSERT OR REPLACE INTO filed_days (venue, id, number, opened_at, body) VALUES (?, ?, ?, ?, ?)",
        args: [venue, f.day.id, f.day.number, f.day.openedAt, pack(f)],
      })),
      { sql: "UPDATE snapshots SET seq = ?, version = ?, body = ? WHERE venue = ? AND seq < ?", args: [now.seq, DATA_VERSION, pack(now.data), venue, now.seq] },
      // The list only ever loses its oldest end, so what is left has no gaps.
      {
        sql: `DELETE FROM ops WHERE venue = :venue AND seq <= :upto
              AND seq < COALESCE((SELECT MIN(seq) FROM ops WHERE venue = :venue AND at >= :since), :upto)`,
        args: { venue, upto: now.seq - KEEP_OPS, since: Date.now() - KEEP_OPS_MS },
      },
    ],
    "write",
  );
  saved.set(venue, now.seq);
  const at = standings.get(venue);
  if (at) at.gone = at.gone.filter((g) => !filing.includes(g));
}

/** Every day no longer in the live data, newest first, whether or not it has reached the files yet. */
export async function filedDays(venue: string): Promise<{ id: string; number: number; openedAt: number }[]> {
  const gone = (await standing(venue))?.gone ?? [];
  const r = await (await db()).execute({ sql: "SELECT id, number, opened_at FROM filed_days WHERE venue = ?", args: [venue] });
  const stored = r.rows.map((d) => ({ id: String(d.id), number: Number(d.number), openedAt: Number(d.opened_at) }));
  const fresh = gone.filter((g) => !stored.some((d) => d.id === g.day.id)).map((g) => ({ id: g.day.id, number: g.day.number, openedAt: g.day.openedAt }));
  return [...stored, ...fresh].sort((a, b) => b.number - a.number);
}

export async function filedDay(venue: string, id: string): Promise<FiledDay | null> {
  const fresh = (await standing(venue))?.gone.find((g) => g.day.id === id);
  if (fresh) return fresh;
  const r = await (await db()).execute({ sql: "SELECT body FROM filed_days WHERE venue = ? AND id = ?", args: [venue, id] });
  return r.rows[0] ? unpack<FiledDay>(r.rows[0].body) : null;
}

/** Sends something that may be large, piece by piece: hosts limit the size of an answer sent in one go. */
export function streamed(v: unknown): Response {
  const bytes = new TextEncoder().encode(JSON.stringify(v));
  const size = 256 * 1024;
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= bytes.length) return c.close();
      c.enqueue(bytes.subarray(at, (at += size)));
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
