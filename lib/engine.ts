"use client";

import { create } from "zustand";
import { now, setServerTime } from "./clock";
import { dropCopy, readCopy, writeCopy } from "./idb";
import { DATA_VERSION, migrate } from "./migrate";
import { DEMO, DEMO_IDLE_MS } from "./mode";
import { uid } from "./orders";
import { apply, type Op, type RuleArgs, type RuleName, type RuleResult } from "./rules";
import { createSeed } from "./seed";
import { within } from "./signal";
import { BUILD, type SyncReply, type SyncRequest } from "./sync-types";
import type { Day, Order, PosData } from "./types";

// Holds the restaurant's data on this device and keeps it in step with the others.
//
// On its own, a device keeps everything in its browser. Linked, it works like this: every tap is applied
// here at once and noted in an outbox; the outbox is sent to the server, which gives each action its place
// in one shared list; every device runs that list. What is on screen is always the shared list so far plus
// whatever this device has not managed to send yet, so it works the same with no internet.

/* ---------- what the screens see ---------- */

interface LinkState {
  /** "welcome" is a device nobody has set up yet. */
  stage: "loading" | "welcome" | "ready" | "unreachable";
  venue: string | null; // null when this device works on its own
  online: boolean;
  waiting: number; // actions not sent yet
  update: string | null; // the newer version of the app, when one has been released
  full: boolean; // the browser has no room left
}

export const useLink = create<LinkState>(() => ({ stage: "loading", venue: null, online: true, waiting: 0, update: null, full: false }));
const say = (s: Partial<LinkState>) => useLink.setState(s);

let data: PosData = createSeed();
const watchers = new Set<(d: PosData) => void>();

export const getData = () => data;
export function watchData(f: (d: PosData) => void) {
  watchers.add(f);
}
function show(next: PosData) {
  if (next === data) return;
  data = next;
  for (const f of watchers) f(next);
}

/* ---------- storage on this device ---------- */

const ALONE = "pos-data";
const LINK = "pos-link";
const OUT = "pos-op:";
const COPY = "shared";

interface Copy {
  venue: string;
  seq: number;
  version: number;
  build: string;
  data: PosData;
}

function saveAlone() {
  try {
    localStorage.setItem(ALONE, JSON.stringify({ state: data, version: DATA_VERSION }));
    if (useLink.getState().full) say({ full: false });
  } catch {
    say({ full: true });
  }
}

function readAlone(): PosData | null {
  try {
    const raw = JSON.parse(localStorage.getItem(ALONE) ?? "null") as { state: PosData; version: number } | null;
    return raw?.state?.settings ? migrate(raw.state, raw.version) : null;
  } catch {
    return null;
  }
}

/* ---------- the shared list ---------- */

let shared: PosData | null = null; // everything the server has confirmed
let seq = 0;
let outbox: { key: string; op: Op }[] = [];
let count = 0;
/** Confirmed lately. Another window may still mention one of these after this window has dealt with it. */
const done = new Set<string>();

function readOutbox(): { key: string; op: Op }[] {
  const found: { key: string; op: Op }[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(OUT)) continue;
    try {
      found.push({ key, op: JSON.parse(localStorage.getItem(key)!) as Op });
    } catch {
      localStorage.removeItem(key);
    }
  }
  return found.sort((a, b) => (a.key < b.key ? -1 : 1));
}

function post(op: Op) {
  const key = `${OUT}${String(++count).padStart(12, "0")}:${op.id}`;
  outbox.push({ key, op });
  try {
    localStorage.setItem(key, JSON.stringify(op));
  } catch {
    say({ full: true }); // still in memory, and about to be sent
  }
  say({ waiting: outbox.length });
}

function settled(gone: Set<string>) {
  for (const id of gone) done.add(id);
  if (done.size > 5000) for (const id of [...done].slice(0, 2500)) done.delete(id);
  outbox = outbox.filter((x) => {
    if (!gone.has(x.op.id)) return true;
    localStorage.removeItem(x.key);
    return false;
  });
}

const rebuild = () => show(outbox.reduce((s, x) => apply(s, x.op).state, shared!));

let saving: ReturnType<typeof setTimeout> | undefined;
function saveShared() {
  clearTimeout(saving);
  saving = setTimeout(() => {
    const venue = useLink.getState().venue;
    if (!venue || !shared) return;
    const mine: Copy = { venue, seq, version: DATA_VERSION, build: BUILD, data: shared };
    // Another window of this browser may be further ahead. Its copy is the better one to keep.
    void writeCopy<Copy>(COPY, mine, (there) => there?.venue !== venue || there.seq <= mine.seq);
  }, 1200);
}

/** Takes in whatever the server had to say. */
function take(r: SyncReply) {
  setServerTime(r.now);
  if (r.build !== BUILD && useLink.getState().update !== r.build) say({ update: r.build });
  const landed = new Set(r.refused);
  let redo = r.refused.length > 0;

  if (r.full && (!shared || r.full.seq >= seq)) {
    shared = migrate(r.full.data, r.full.version);
    seq = r.full.seq;
    redo = true;
  }
  let own = 0;
  for (const { seq: n, op } of r.ops) {
    if (n <= seq || !shared) continue;
    if (n !== seq + 1) break; // something is missing in between; the next question asks from where we are
    shared = apply(shared, op).state;
    seq = n;
    landed.add(op.id);
    // Our own next action, exactly as we ran it, is on screen already. Anything else has to go in before it.
    const next = outbox[own]?.op;
    if (next?.id === op.id && next.at === op.at) own++;
    else redo = true;
  }
  // Sent before, but the answer got lost on the way: it is in the list already.
  for (const x of outbox) {
    if (landed.has(x.op.id) || !(r.places[x.op.id] <= seq)) continue;
    landed.add(x.op.id);
    redo = true;
  }
  settled(landed);
  if (redo) rebuild();
  say({ waiting: outbox.length });
  if (landed.size || redo) saveShared();
}

class Unlinked extends Error {}

async function ask(init?: { body: SyncRequest }, signal?: AbortSignal): Promise<SyncReply> {
  const res = await fetch(init ? "/api/sync" : `/api/sync?since=${seq}`, {
    method: init ? "POST" : "GET",
    headers: init ? { "Content-Type": "application/json" } : undefined,
    body: init ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: within(init ? 20_000 : 35_000, signal),
  });
  if (res.status === 401) throw new Unlinked();
  if (!res.ok) throw new Error(`sync ${res.status}`);
  return (await res.json()) as SyncReply;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BACKOFF = [500, 1000, 2000, 4000, 8000];

let sending: Promise<void> | null = null;
let sendSoon: ReturnType<typeof setTimeout> | undefined;

/** Sends the outbox until it is empty, trying again for as long as it takes. One at a time, so order is kept. */
function send(): Promise<void> {
  sending ??= (async () => {
    let failed = 0;
    while (outbox.length && useLink.getState().venue) {
      try {
        take(await ask({ body: { since: seq, ops: outbox.slice(0, 100).map((x) => x.op) } }));
        failed = 0;
        say({ online: true });
      } catch (e) {
        if (e instanceof Unlinked) return forget();
        failed++;
        if (failed > 1) say({ online: false });
        await Promise.race([pause(BACKOFF[Math.min(failed - 1, BACKOFF.length - 1)]), nudge()]);
      }
    }
  })().finally(() => {
    sending = null;
    if (outbox.length && useLink.getState().venue) void send();
  });
  return sending;
}

/* Something that makes it worth trying again now: the screen came back, or the internet did. */
let nudgers: (() => void)[] = [];
const nudge = () => new Promise<void>((r) => nudgers.push(r));
let listening: AbortController | null = null;

function wake() {
  for (const go of nudgers.splice(0)) go();
  listening?.abort();
}

const AWAY = 10 * 60_000;
let hiddenAt = 0;

/** Keeps one question open with the server, "what is new?", for as long as the app is open. */
async function listen() {
  let failed = 0;
  for (;;) {
    if (!useLink.getState().venue) return;
    if (hiddenAt && Date.now() - hiddenAt > AWAY) {
      await nudge(); // nobody is looking; catch up when they are
      continue;
    }
    listening = new AbortController();
    const asked = listening;
    try {
      take(await ask(undefined, asked.signal));
      failed = 0;
      say({ online: true });
    } catch (e) {
      if (e instanceof Unlinked) return forget();
      if (asked.signal.aborted) continue;
      failed++;
      if (failed > 1 || !navigator.onLine) say({ online: false });
      await Promise.race([pause(BACKOFF[Math.min(failed - 1, BACKOFF.length - 1)]), nudge()]);
    }
  }
}

/* ---------- doing things ---------- */

/** Runs an action here and now, and passes it on if this device is linked. */
export function dispatch<K extends RuleName>(kind: K, args: RuleArgs<K>): RuleResult<K> {
  // Written out and read back first, so what runs here is exactly what will run everywhere else.
  const op = JSON.parse(JSON.stringify({ id: uid(14), at: now(), kind, args })) as Op;
  const { state, result } = apply(data, op);
  if (state !== data) {
    if (useLink.getState().venue) {
      post(op);
      clearTimeout(sendSoon);
      sendSoon = setTimeout(() => void send(), 15);
      show(state);
    } else {
      meanwhile?.push(op);
      show(state);
      saveAlone();
    }
  }
  return result as RuleResult<K>;
}

/** Replaces everything on a device that works on its own: the demo, or a restaurant being set up. */
export function replaceAll(next: PosData) {
  if (useLink.getState().venue) return;
  show(next);
  saveAlone();
}

/** Back to the first screen, from looking round the example, to set up a real restaurant or join one. */
export function openWelcome() {
  if (!DEMO && !useLink.getState().venue) say({ stage: "welcome" });
}

export function closeWelcome() {
  say({ stage: "ready" });
}

/** Is there a restaurant on this device already, the demo included? */
export const hasData = () => !!useLink.getState().venue || localStorage.getItem(ALONE) !== null;

/* ---------- starting up ---------- */

let started = false;

export function start() {
  if (started) return;
  started = true;

  window.addEventListener("storage", (e) => {
    if (e.key === LINK) return location.reload(); // linked or unlinked in another window
    if (e.key === ALONE && e.newValue && !useLink.getState().venue) {
      const next = readAlone();
      if (next) {
        show(next);
        if (useLink.getState().stage === "welcome") say({ stage: "ready" });
      }
    }
    if (e.key?.startsWith(OUT) && e.newValue && shared) {
      // Done in another window of this browser: show it at once, before it has been to the server and back.
      const op = JSON.parse(e.newValue) as Op;
      count = Math.max(count, Number(e.key.slice(OUT.length, OUT.length + 12)) || 0);
      if (done.has(op.id) || outbox.some((x) => x.op.id === op.id)) return;
      outbox.push({ key: e.key, op });
      show(apply(data, op).state);
      say({ waiting: outbox.length });
    }
  });
  window.addEventListener("online", wake);
  window.addEventListener("offline", () => useLink.getState().venue && say({ online: false }));
  window.addEventListener("pageshow", (e) => e.persisted && wake());
  document.addEventListener("visibilitychange", () => {
    const was = hiddenAt;
    hiddenAt = document.hidden ? Date.now() : 0;
    // A phone that slept may be holding a dead connection, so ask again rather than wait for it to fail.
    if (!document.hidden && was && Date.now() - was > 5_000) wake();
  });

  void begin();
  watchDemo();
}

/** On the public demo, only the made-up restaurant runs, and only for so long. Then it starts on a fresh one. */
const staleDemo = (d: PosData) => DEMO && !(d.settings.demo && (d.settings.demoEnds ?? 0) > Date.now());

async function begin() {
  const venue = localStorage.getItem(LINK);
  if (venue) return beginLinked(venue);
  const mine = readAlone();
  if (mine && !staleDemo(mine)) {
    show(mine);
    saveAlone(); // data from an older version is stored in its new form
    dispatch("pickUp", []);
    return say({ stage: "ready" });
  }
  // Nothing stored. Browsers sometimes clear a site's storage while keeping its cookies: if the server still
  // knows this device, it carries on where it was instead of starting again.
  const known = await venueInfo(2500);
  if (known?.venue) {
    localStorage.setItem(LINK, known.venue);
    return beginLinked(known.venue);
  }
  if (!DEMO) return say({ stage: "welcome" });
  replaceAll(createSeed());
  say({ stage: "ready" });
}

/** Also for a demo left open: checked now and then, not only when the page loads. */
function watchDemo() {
  let touched = Date.now();
  for (const e of ["pointerdown", "keydown"]) window.addEventListener(e, () => (touched = Date.now()), { capture: true, passive: true });
  const look = () => {
    if (useLink.getState().stage !== "ready" || document.hidden) return;
    if (!useLink.getState().venue && staleDemo(data)) return location.reload();
    // Never under the eyes of someone using it.
    if (data.settings.demo && Date.now() - touched > DEMO_IDLE_MS) dispatch("pickUp", []);
  };
  setInterval(look, 60_000);
  document.addEventListener("visibilitychange", look);
}

async function beginLinked(venue: string) {
  const copy = await readCopy<Copy>(COPY);
  outbox = readOutbox();
  count = Math.max(0, ...outbox.map((x) => Number(x.key.slice(OUT.length, OUT.length + 12)) || 0));
  say({ venue, waiting: outbox.length });
  if (copy?.venue === venue) {
    shared = migrate(copy.data, copy.version);
    seq = copy.seq;
    rebuild();
    say({ stage: "ready" });
  }
  // A copy made by an older version of the app is replaced, in case that version worked something out differently.
  if (!shared || copy?.build !== BUILD) {
    for (let tries = 0; ; tries++) {
      try {
        take(await ask({ body: { since: seq, ops: outbox.slice(0, 100).map((x) => x.op), full: true } }));
        say({ stage: "ready", online: true });
        break;
      } catch (e) {
        if (e instanceof Unlinked) return forget();
        say({ online: false });
        if (shared) break; // carry on with the copy; the loops below keep trying
        if (tries > 1) say({ stage: "unreachable" });
        await Promise.race([pause(BACKOFF[Math.min(tries, BACKOFF.length - 1)]), nudge()]);
      }
    }
  }
  if (data.settings.demo) dispatch("pickUp", []);
  void send();
  void listen();
}

/* ---------- linking ---------- */

interface VenueInfo {
  available: boolean;
  venue: string | null;
}

let info: Promise<VenueInfo | null> | null = null;

export function venueInfo(timeoutMs = 8000): Promise<VenueInfo | null> {
  info ??= fetch("/api/venue", { cache: "no-store", signal: within(timeoutMs) })
    .then((r) => (r.ok ? (r.json() as Promise<VenueInfo>) : null))
    .catch(() => null)
    .then((v) => {
      if (!v) info = null; // could not ask; try again next time
      return v;
    });
  return info;
}

export async function askVenue<T>(body: object): Promise<T> {
  const res = await fetch("/api/venue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: within(25_000) }).catch(() => {
    throw new Error("No internet connection. Try again when you are online.");
  });
  const out = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(out.error || "Something went wrong. Try again.");
  return out;
}

async function readVenue<T>(query: string): Promise<T> {
  const res = await fetch(`/api/venue?${query}`, { cache: "no-store", signal: within(25_000) }).catch(() => null);
  if (!res?.ok) throw new Error("Could not get the older days. Check the internet and try again.");
  return (await res.json()) as T;
}

export interface DayRef {
  id: string;
  number: number;
  openedAt: number;
}

/** Trading days old enough to be kept online only. */
export const filedDays = () => readVenue<DayRef[]>("days");
export const filedDay = (id: string) => readVenue<{ day: Day; orders: Order[] } | null>(`day=${encodeURIComponent(id)}`);

/** "Chrome on Windows", "Safari on iPad": enough to tell devices apart in a list. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  const pad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const os = pad ? "iPad" : /iPhone/.test(ua) ? "iPhone" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android phone" : "Android tablet") : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Linux";
  const app = /Edg\//.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" : "Safari";
  return `${app} on ${os}`;
}

/** What is done here while the server is still taking the restaurant in. It has to follow, or only this device has it. */
let meanwhile: Op[] | null = null;
let sharing: Promise<string> | null = null;

/** Puts this device's data on the server so others can join. Returns the recovery code, shown once. */
export function shareVenue(): Promise<string> {
  sharing ??= share().finally(() => {
    sharing = meanwhile = null;
  });
  return sharing;
}

async function share(): Promise<string> {
  const sent = data;
  meanwhile = [];
  const r = await askVenue<{ venue: string; recovery: string }>({ do: "create", name: sent.settings.businessName, device: deviceName(), data: sent, version: DATA_VERSION });
  shared = sent;
  seq = 0;
  outbox = [];
  info = null;
  await writeCopy<Copy>(COPY, { venue: r.venue, seq, version: DATA_VERSION, build: BUILD, data: sent });
  localStorage.setItem(LINK, r.venue);
  localStorage.removeItem(ALONE);
  for (const op of meanwhile) post(op);
  say({ venue: r.venue, online: true, waiting: outbox.length });
  rebuild();
  void send();
  void listen();
  return r.recovery;
}

/** Joins a restaurant that is already shared. What was on this device before is replaced by it. */
export async function joinVenue(code: string) {
  const r = await askVenue<{ venue: string }>({ do: "join", code, device: deviceName() });
  await clear();
  localStorage.setItem(LINK, r.venue);
  location.assign("/order");
}

/** Takes this device out of the restaurant. The restaurant's data stays on the server. */
export async function leaveVenue() {
  await askVenue({ do: "leave" });
  await forget();
}

async function clear() {
  for (const x of readOutbox()) localStorage.removeItem(x.key);
  localStorage.removeItem(ALONE);
  localStorage.removeItem(LINK);
  sessionStorage.removeItem("pos-session");
  await dropCopy(COPY);
}

/** The server says this device is no longer part of the restaurant. */
async function forget() {
  say({ venue: null });
  await clear();
  location.assign("/order");
}
