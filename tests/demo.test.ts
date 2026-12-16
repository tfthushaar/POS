import { describe, expect, it } from "vitest";
import { pickUp } from "@/lib/demo";
import { lasted } from "@/lib/orders";
import { createSeed } from "@/lib/seed";
import type { PosData } from "@/lib/types";

const MIN = 60_000;
const start = new Date(2026, 11, 16, 16, 15, 7, 123).getTime();

const cooking = (d: PosData, now: number) => d.tickets.filter((t) => t.status === "new").map((t) => Math.round((now - t.createdAt) / MIN)).sort((a, b) => a - b);
const open = (d: PosData, now: number) => d.orders.filter((o) => o.status === "open").map((o) => Math.round((now - o.createdAt) / MIN));

describe("a demo someone comes back to", () => {
  const was = createSeed(start);

  it("is left alone while it is in use", () => {
    expect(pickUp(was, start + 5 * MIN)).toBe(was);
  });

  it("is as they left it, hours later", () => {
    for (const hours of [0.5, 3, 8.05, 11.9]) {
      const now = start + hours * 60 * MIN;
      const d = pickUp(was, now);
      expect(Math.max(...cooking(d, now))).toBeLessThan(20);
      expect(cooking(d, now).map((m, i) => Math.abs(m - cooking(was, start)[i])).every((x) => x <= 1)).toBe(true);
      expect(Math.max(...open(d, now))).toBeLessThan(80);
    }
  });

  it("has nothing in the future but what is still to come, and ends when it would have", () => {
    const now = start + 8 * 60 * MIN;
    const d = pickUp(was, now);
    expect(d.settings.demoEnds).toBe(was.settings.demoEnds);
    for (const o of d.orders) expect(Math.max(o.createdAt, o.closedAt ?? 0, ...o.payments.map((p) => p.at), ...o.lines.map((l) => l.sentAt ?? 0))).toBeLessThanOrEqual(now);
    for (const t of d.tickets) expect(Math.max(t.createdAt, t.readyAt ?? 0)).toBeLessThanOrEqual(now);
    for (const s of d.shifts) expect(Math.max(s.start, s.end ?? 0)).toBeLessThanOrEqual(now);
  });

  it("moves on a booking that was missed, to a time people book, and leaves the ones still to come", () => {
    const now = start + 8 * 60 * MIN;
    const at = (d: PosData, name: string) => d.bookings.find((b) => b.name === name)!.at;
    const d = pickUp(was, now);
    for (const name of ["Priya Patel", "Tom Okafor"]) {
      expect(at(d, name)).toBeGreaterThan(now);
      expect(at(d, name) % (15 * MIN)).toBe(0);
    }
    expect(at(d, "Okoro family")).toBe(at(was, "Okoro family"));
  });

  it("changes nothing but times", () => {
    const blank = (d: PosData) => JSON.stringify(d, (_, v) => (typeof v === "number" && v > 1e12 ? 0 : v));
    expect(blank(pickUp(was, start + 8 * 60 * MIN))).toBe(blank(was));
  });

  it("counts from the last thing done, not from when it began", () => {
    const used = structuredClone(was);
    const done = start + 120 * MIN + 41;
    used.tickets[0].createdAt = done;
    const now = done + 6 * 60 * MIN;
    expect(pickUp(used, now).tickets[0].createdAt).toBe(now);
    expect(pickUp(used, done + 5 * MIN)).toBe(used);
  });
});

describe("how long something has taken", () => {
  it("is in minutes, and from an hour in hours", () => {
    expect([0, 38, 59, 60, 75, 483].map(lasted)).toEqual(["0 min", "38 min", "59 min", "1h 0m", "1h 15m", "8h 3m"]);
  });
});
