import { describe, expect, it } from "vitest";
import { dayReport, dayShifts } from "@/lib/report";
import { apply, type Op } from "@/lib/rules";
import { newRestaurant } from "@/lib/seed";
import { computeTotals } from "@/lib/totals";
import type { Day, PosData, Staff } from "@/lib/types";

const H = 3600_000;
const T0 = Date.UTC(2026, 11, 1, 9);
const day = (number: number, openedAt: number, closedAt: number | null): Day => ({ id: `d${number}`, number, openedAt, openedBy: "a", float: 0, cashMoves: [], orderSeq: 0, closedAt, closedBy: null, counted: null });
const sam = (id: string): Staff => ({ id, name: "Sam", pin: "1111", role: "server", rate: 1200 });

describe("staff hours", () => {
  const lunch = day(1, T0 + 2 * H, T0 + 6 * H);
  const dinner = day(2, T0 + 8 * H, null);
  const shifts = [
    { id: "s1", staffId: "a", start: T0 + 1 * H, end: T0 + 6 * H },
    { id: "s2", staffId: "b", start: T0 + 7 * H, end: null },
  ];

  it("counts each shift in one day, even when a place opens twice on one date", () => {
    const at = (d: Day) => dayShifts(d, [lunch, dinner], shifts, [sam("a"), sam("b")], T0 + 10 * H).map((h) => h.start);
    expect(at(lunch)).toEqual([T0 + 1 * H]);
    expect(at(dinner)).toEqual([T0 + 7 * H]);
  });
});

describe("tips", () => {
  it("are kept apart for two people with the same name", () => {
    const { data, manager } = newRestaurant({ name: "T", region: "GB", person: "Alex", pin: "1234", tables: 4, menu: "example" });
    let s: PosData = { ...data, staff: [...data.staff, sam("a"), sam("b")] };
    let n = 0;
    const run = (kind: Op["kind"], ...args: unknown[]) => {
      const r = apply(s, { id: `op${String(++n).padStart(6, "0")}`, at: T0 + n * 1000, kind, args });
      s = r.state;
      return r.result;
    };
    run("openDay", 0, manager, true);
    const item = s.items.find((i) => !i.modifierGroupIds.length)!;
    for (const [who, tip] of [["a", 100], ["b", 250]] as const) {
      const o = run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, who) as string;
      run("addLines", o, [{ itemId: item.id, optionIds: [], note: "", qty: 1 }]);
      run("addPayment", o, { method: "card", amount: item.price, tip, tendered: null, by: who });
    }
    const r = dayReport(s.days[0], s.orders, s.staff, s.categories);
    expect(r.staff.map((p) => [p.name, p.tips]).sort()).toEqual([["Sam", 100], ["Sam", 250]]);
    expect(r.tips).toBe(350);
  });
});

describe("sales by hour", () => {
  it("go in the order they were traded, past midnight too", () => {
    const { data, manager } = newRestaurant({ name: "T", region: "GB", person: "Alex", pin: "1234", tables: 4, menu: "example" });
    let s: PosData = data;
    let n = 0;
    const run = (at: number, kind: Op["kind"], ...args: unknown[]) => {
      const r = apply(s, { id: `op${String(++n).padStart(6, "0")}`, at, kind, args });
      s = r.state;
      return r.result;
    };
    const five = new Date(2026, 11, 1, 17).getTime();
    run(five, "openDay", 0, manager, true);
    const item = s.items.find((i) => !i.modifierGroupIds.length)!;
    for (const later of [1, 6, 7, 8]) {
      const o = run(five + later * H, "createOrder", { type: "takeaway", tableId: null, guests: 1 }, manager) as string;
      run(five + later * H, "addLines", o, [{ itemId: item.id, optionIds: [], note: "", qty: 1 }]);
      run(five + later * H, "addPayment", o, { method: "card", amount: item.price, tip: 0, tendered: null, by: manager });
    }
    expect(dayReport(s.days[0], s.orders, s.staff, s.categories).hours.map((h) => h.hour)).toEqual([18, 23, 0, 1]);
  });
});

describe("the money lines", () => {
  // What the Money tab lists has to come to "Money taken" and "Billed", whatever happened that day.
  it.each(["GB", "IN"] as const)("add up in %s, with a discount, service, a tip, paying over and a refund", (region) => {
    const { data, manager } = newRestaurant({ name: "T", region, person: "Alex", pin: "1234", tables: 4, menu: "example" });
    for (const taxInclusive of [true, false]) {
      let s: PosData = { ...data, settings: { ...data.settings, taxInclusive, serviceRate: 12.5, serviceDefaultOn: true } };
      let n = 0;
      const run = (kind: Op["kind"], ...args: unknown[]) => {
        const r = apply(s, { id: `op${String(++n).padStart(6, "0")}`, at: T0 + n * 1000, kind, args });
        s = r.state;
        return r.result;
      };
      run("openDay", 0, manager, true);
      const items = s.items.filter((i) => !i.modifierGroupIds.length).slice(0, 3);
      const o = run("createOrder", { type: "dine-in", tableId: s.tables[0].id, guests: 2 }, manager) as string;
      run("addLines", o, items.map((i) => ({ itemId: i.id, optionIds: [], note: "", qty: 3 })));
      run("setDiscount", o, { kind: "percent", value: 10, reason: "Regular", by: manager, approvedBy: manager });
      const due = computeTotals(s.orders.find((x) => x.id === o)!).total;
      run("addPayment", o, { method: "cash", amount: due, tip: 300, tendered: null, by: manager });
      run("refund", o, { amount: 250, method: "cash", reason: "Cold", by: manager, approvedBy: manager });
      // A second phone took the same payment while it was offline.
      s = { ...s, orders: s.orders.map((x) => (x.id === o ? { ...x, payments: [...x.payments, { ...x.payments[0], id: "twice", tip: 0 }] } : x)) };

      const r = dayReport(s.days[0], s.orders, s.staff, s.categories);
      expect(r.discounts).toBeGreaterThan(0);
      expect(r.service).toBeGreaterThan(0);
      expect(r.refunds).toBe(250);
      expect(r.overpaid).toBe(due);
      expect(r.taxAdded > 0).toBe(!taxInclusive);
      expect(r.gross - r.discounts + r.service + r.taxAdded + r.rounding + r.tips + r.overpaid - r.refunds).toBe(r.collected);
      expect(r.net + r.tax + r.service + r.rounding).toBe(r.total);
      expect(r.byMethod.reduce((t, p) => t + p.amount - p.refunds, 0)).toBe(r.collected);
    }
  });
});
