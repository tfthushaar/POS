import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Op, RuleArgs, RuleName } from "@/lib/rules";
import { apply } from "@/lib/rules";
import { newRestaurant } from "@/lib/seed";
import type { PosData } from "@/lib/types";

// The server against a real database file: what it stores, who it lets in, and that nothing is lost or doubled.

vi.mock("next/server", () => ({ after: (f: () => unknown) => void f() }));

const file = join(tmpdir(), `pos-test-${process.pid}-${Date.now()}.db`);
let venue: typeof import("@/lib/server/venue");

beforeAll(async () => {
  process.env.TURSO_DATABASE_URL = `file:${file.replace(/\\/g, "/")}`;
  venue = await import("@/lib/server/venue");
});
afterAll(() => {
  for (const end of ["", "-wal", "-shm"]) {
    try {
      rmSync(file + end);
    } catch {
      // Windows may still hold it; it is in the temp folder either way.
    }
  }
});

let n = 0;
const op = <K extends RuleName>(kind: K, ...args: RuleArgs<K>): Op => ({ id: `device-op-${++n}`, at: Date.now(), kind, args });
const fresh = () => newRestaurant({ name: "Test", region: "GB", person: "Alex", pin: "1234", tables: 4, menu: "example" });
const asking = (token: string) => new Request("https://till.example/api/sync", { headers: { cookie: `other=1; pos_device=${token}` } });

describe("devices", () => {
  it("lets a device in with its own key, and nobody else", async () => {
    const { data } = fresh();
    const a = await venue.createVenue("Test", data, 3, "Till");
    expect(await venue.seatOf(asking(a.token))).toEqual({ venue: a.venue, device: a.device });
    expect(await venue.seatOf(asking("wrong"))).toBeNull();
    expect(await venue.seatOf(new Request("https://till.example/"))).toBeNull();
  });

  it("links with a six-digit code or the recovery code, and forgets a removed device", async () => {
    const { data } = fresh();
    const a = await venue.createVenue("Test", data, 3, "Till");
    const seat = { venue: a.venue, device: a.device };
    const { code } = await venue.makeCode(seat);
    expect(code).toMatch(/^\d{6}$/);
    const b = await venue.joinVenue(`${code.slice(0, 3)} ${code.slice(3)}`, "Kitchen");
    expect(b?.venue).toBe(a.venue);
    const c = await venue.joinVenue(a.recovery.toLowerCase().replace(/-/g, " "), "Phone");
    expect(c?.venue).toBe(a.venue);
    expect(await venue.joinVenue("000000" === code ? "111111" : "000000", "Nobody")).toBeNull();
    expect(await venue.joinVenue("AAAA-AAAA-AAAA-AAAA", "Nobody")).toBeNull();
    expect((await venue.devicesOf(seat)).map((d) => d.name)).toEqual(["Till", "Kitchen", "Phone"]);
    await venue.removeDevice(seat, b!.device);
    expect(await venue.seatOf(asking(b!.token))).toBeNull();
    expect(await venue.devicesOf(seat)).toHaveLength(2);
  });

  it("replaces the recovery code", async () => {
    const a = await venue.createVenue("Test", fresh().data, 3, "Till");
    const seat = { venue: a.venue, device: a.device };
    expect(await venue.isRecovery(seat, a.recovery)).toBe(true);
    const next = await venue.newRecovery(seat);
    expect(await venue.isRecovery(seat, a.recovery)).toBe(false);
    expect(await venue.isRecovery(seat, next)).toBe(true);
    expect(await venue.joinVenue(a.recovery, "Nobody")).toBeNull();
  });
});

describe("the list of actions", () => {
  it("keeps one order for everyone and never doubles an action that is sent again", async () => {
    const { data, manager } = fresh();
    const a = await venue.createVenue("Test", data, 3, "Till");
    const first = [op("openDay", 0, manager, true), op("createOrder", { type: "takeaway", tableId: null, guests: 1 }, manager)];
    expect(await venue.append(a.venue, a.device, first)).toEqual({ [first[0].id]: 1, [first[1].id]: 2 });
    const more = op("cashMove", "in", 100, "Change", manager, null);
    expect(await venue.append(a.venue, a.device, [...first, more])).toEqual({ [first[0].id]: 1, [first[1].id]: 2, [more.id]: 3 });
    const list = await venue.opsSince(a.venue, 0);
    expect(list.map((x) => x.seq)).toEqual([1, 2, 3]);
    const here = list.reduce<PosData>((s, x) => apply(s, x.op).state, data);
    expect((await venue.standing(a.venue))!.data).toEqual(here);
  });

  it("numbers actions without gaps when many devices send at once", async () => {
    const { data, manager } = fresh();
    const a = await venue.createVenue("Test", data, 3, "Till");
    await Promise.all(Array.from({ length: 25 }, (_, i) => venue.append(a.venue, `d${i}`, [op("cashMove", "in", i + 1, "x", manager, null), op("cashMove", "out", i + 1, "y", manager, null)])));
    const list = await venue.opsSince(a.venue, 0);
    expect(list.map((x) => x.seq)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(new Set(list.map((x) => x.op.id)).size).toBe(50);
  });

  it("turns away what is not an action, and mends a clock that runs ahead", () => {
    expect(venue.readOp({ id: "abcdefgh", at: Date.now(), kind: "dropEverything", args: [] })).toBeNull();
    expect(venue.readOp({ id: "abcdefgh", at: Date.now(), kind: "constructor", args: [] })).toBeNull();
    expect(venue.readOp({ id: "x", at: Date.now(), kind: "openDay", args: [] })).toBeNull();
    expect(venue.readOp(null)).toBeNull();
    const ahead = venue.readOp({ id: "abcdefgh", at: Date.now() + 86400_000, kind: "openDay", args: [0, "x", true] });
    expect(ahead!.at).toBeLessThanOrEqual(Date.now());
    const yesterday = Date.now() - 86400_000;
    expect(venue.readOp({ id: "abcdefgh", at: yesterday, kind: "openDay", args: [0, "x", true] })!.at).toBe(yesterday);
  });

  it("wakes a waiting device the moment something happens", async () => {
    const { data, manager } = fresh();
    const a = await venue.createVenue("Test", data, 3, "Till");
    const began = Date.now();
    const waiting = venue.waitFor(a.venue, 0, 5000, new AbortController().signal);
    setTimeout(() => void venue.append(a.venue, a.device, [op("openDay", 0, manager, true)]), 60);
    expect(await waiting).toBe(true);
    expect(Date.now() - began).toBeLessThan(450);
    expect(await venue.waitFor(a.venue, 1, 80, new AbortController().signal)).toBe(false);
  });

  it("files old days with a snapshot and leaves guests' details out of them", async () => {
    const { data, manager } = fresh();
    const a = await venue.createVenue("Test", data, 3, "Till");
    const item = data.items.find((i) => !i.modifierGroupIds.length)!;
    const ops: Op[] = [];
    for (let i = 0; i < 17; i++) {
      ops.push(op("openDay", 0, manager, true));
      const made = op("createOrder", { type: "takeaway", tableId: null, guests: 1 }, manager);
      const id = `${made.id}0`;
      ops.push(
        made,
        op("addLines", id, [{ itemId: item.id, optionIds: [], note: "", qty: 1 }]),
        op("patchOrder", id, { customer: { name: "Jo Smith", phone: "07700900111", address: "" } }),
        op("addPayment", id, { method: "card", amount: item.price, tip: 0, tendered: null, by: manager }),
        op("closeDay", 0, manager),
      );
    }
    ops.push(op("openDay", 0, manager, true));
    for (let i = 0; i < ops.length; i += 40) await venue.append(a.venue, a.device, ops.slice(i, i + 40));
    const days = await venue.filedDays(a.venue);
    expect(days).toHaveLength(4);
    const now = (await venue.standing(a.venue))!;
    expect(now.data.days).toHaveLength(14);
    await venue.storeSnapshot(a.venue, now);
    expect((await venue.standing(a.venue))!.gone).toHaveLength(0);
    expect(await venue.filedDays(a.venue)).toEqual(days);
    const old = await venue.filedDay(a.venue, days[days.length - 1].id);
    expect(old!.day.number).toBe(1);
    expect(old!.orders).toHaveLength(1);
    expect(JSON.stringify(old)).not.toContain("Jo Smith");
    expect(await venue.filedDay("someoneelse", days[0].id)).toBeNull();
  });
});

describe("the public demo", () => {
  it("clears restaurants nobody has opened for a week, and only those", async () => {
    const { db } = await import("@/lib/server/db");
    const left = await venue.createVenue("Left", fresh().data, 3, "Till");
    const used = await venue.createVenue("Used", fresh().data, 3, "Till");
    await venue.append(left.venue, left.device, [op("openDay", 0, "x", false)]);
    const old = Date.now() - 8 * 86400_000;
    await (await db()).execute({ sql: "UPDATE venues SET created_at = ? WHERE id IN (?, ?)", args: [old, left.venue, used.venue] });
    await (await db()).execute({ sql: "UPDATE devices SET seen_at = ? WHERE id = ?", args: [old, left.device] });
    await venue.clearDemos();
    expect(await venue.standing(left.venue)).toBeNull();
    expect(await venue.opsSince(left.venue, 0)).toEqual([]);
    expect(await venue.standing(used.venue)).not.toBeNull();
  });
});
