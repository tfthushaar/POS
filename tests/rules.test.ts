import { describe, expect, it } from "vitest";
import { apply, oldDays, type Op, type RuleArgs, type RuleName, type RuleResult } from "@/lib/rules";
import { newRestaurant } from "@/lib/seed";
import { computeTotals } from "@/lib/totals";
import type { PosData } from "@/lib/types";

const DAY = 86400_000;
const T0 = Date.UTC(2026, 11, 1, 12);

/** A little restaurant to run actions on, the way a device does. */
function till(tables = 4) {
  const { data, manager } = newRestaurant({ name: "Test", region: "GB", person: "Alex", pin: "1234", tables, menu: "example" });
  let s: PosData = data;
  let n = 0;
  let at = T0;
  const log: Op[] = [];
  const run = <K extends RuleName>(kind: K, ...args: RuleArgs<K>): RuleResult<K> => {
    const op = JSON.parse(JSON.stringify({ id: `op${String(++n).padStart(6, "0")}`, at: (at += 1000), kind, args })) as Op;
    log.push(op);
    const r = apply(s, op);
    s = r.state;
    return r.result as RuleResult<K>;
  };
  return {
    run,
    log,
    start: data,
    manager,
    get s() {
      return s;
    },
    later: (ms: number) => (at += ms),
    item: (name: string) => s.items.find((i) => i.name === name)!,
    order: (id: string) => s.orders.find((o) => o.id === (s.moved[id] ?? id))!,
  };
}

const line = (itemId: string, qty = 1, optionIds: string[] = []) => ({ itemId, optionIds, note: "", qty });
const plainItem = (t: ReturnType<typeof till>) => t.s.items.find((i) => !i.modifierGroupIds.length)!;

describe("running actions", () => {
  it("gives every device the same data from the same list", () => {
    const t = till();
    t.run("openDay", 10000, t.manager, true);
    const o = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[0].id, guests: 2 }, t.manager)!;
    t.run("addLines", o, [line(plainItem(t).id, 2)]);
    t.run("send", o, t.order(o).lines.map((l) => l.id));
    t.run("patchOrder", o, { customer: { name: "Jo", phone: "07700900111", address: "" } });
    t.run("addPayment", o, { method: "cash", amount: computeTotals(t.order(o)).total, tip: 0, tendered: null, by: t.manager });
    const again = t.log.reduce((s, op) => apply(s, op).state, t.start);
    expect(again).toEqual(t.s);
    expect(t.order(o).status).toBe("paid");
    expect(t.s.guests).toHaveLength(1);
  });

  it("changes nothing when an action cannot be run", () => {
    const t = till();
    const before = t.s;
    t.run("addLines", "nowhere", null as never);
    t.run("setQty", "nowhere", "nothing", 3);
    expect(t.s).toBe(before);
  });

  it("puts two people seating one table on one bill, and follows the second one's items there", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const init = { type: "dine-in" as const, tableId: t.s.tables[0].id, guests: 2 };
    const a = t.run("createOrder", init, t.manager)!;
    t.run("createOrder", init, t.manager);
    const second = `op${String(t.log.length).padStart(6, "0")}0`; // the id the other device gave its own order
    t.run("addLines", second, [line(plainItem(t).id)]);
    expect(t.s.orders.filter((o) => o.status === "open")).toHaveLength(1);
    expect(t.order(a).lines).toHaveLength(1);
  });

  it("records a payment taken for an order that was joined onto another meanwhile", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const a = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[0].id, guests: 2 }, t.manager)!;
    const b = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[1].id, guests: 2 }, t.manager)!;
    for (const o of [a, b]) t.run("addLines", o, [line(plainItem(t).id)]);
    expect(t.run("mergeInto", a, b)).toBe(true);
    t.run("addPayment", a, { method: "card", amount: 500, tip: 0, tendered: null, by: t.manager });
    expect(t.order(b).payments).toHaveLength(1);
    expect(t.order(b).guests).toBe(4);
  });

  it("splits a kitchen ticket when only some of its items move to another table", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const a = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[0].id, guests: 2 }, t.manager)!;
    const b = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[1].id, guests: 2 }, t.manager)!;
    const same = t.s.items.filter((i) => i.categoryId === plainItem(t).categoryId && !i.modifierGroupIds.length).slice(0, 2);
    t.run("addLines", a, same.map((i) => line(i.id)));
    const ids = t.order(a).lines.map((l) => l.id);
    t.run("send", a, ids);
    expect(t.s.tickets).toHaveLength(1);
    expect(t.run("moveLines", a, [ids[0]], b)).toBe(true);
    expect(t.s.tickets.map((k) => [k.orderId, k.items.length])).toEqual([[a, 1], [b, 1]]);
    expect(t.s.tickets[1].label).toContain("2");
  });

  it("never sends the same line to the kitchen twice", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const o = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
    t.run("addLines", o, [line(plainItem(t).id)]);
    const ids = t.order(o).lines.map((l) => l.id);
    expect(t.run("send", o, ids)).toBe(1);
    expect(t.run("send", o, ids)).toBe(0);
    expect(t.s.tickets).toHaveLength(1);
  });

  it("closes a part-paid bill once nothing is left to pay, however that came about", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const o = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
    const item = plainItem(t);
    t.run("addLines", o, [line(item.id)]);
    const other = t.s.items.find((i) => i.id !== item.id && !i.modifierGroupIds.length)!;
    t.run("addLines", o, [line(other.id)]);
    const ids = t.order(o).lines.map((l) => l.id);
    t.run("send", o, ids);
    t.run("addPayment", o, { method: "card", amount: item.price, tip: 0, tendered: null, by: t.manager });
    expect(t.order(o).status).toBe("open");
    t.run("voidLine", o, ids[1], { reason: "Wrong item", by: t.manager, approvedBy: t.manager, at: T0 });
    expect(t.order(o).status).toBe("paid");
    expect(t.run("closeFree", o)).toBe(false);
  });

  it("keeps two people's changes to the same dish", () => {
    const t = till();
    const item = plainItem(t);
    t.run("saveItem", { ...item, price: 999 }, ["price"]);
    t.run("saveItem", { ...item, name: "Renamed" }, ["name"]);
    expect(t.item("Renamed")).toMatchObject({ id: item.id, price: 999 });
    t.run("deleteItem", item.id);
    t.run("saveItem", { ...item, price: 1 }, ["price"]);
    expect(t.s.items.some((i) => i.id === item.id)).toBe(false);
  });

  it("counts stock once, and gives it back when an item is taken off", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const item = plainItem(t);
    t.run("saveItem", { ...item, stock: 3 }, ["stock"]);
    const a = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
    const b = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
    expect(t.run("addLines", a, [line(item.id, 2)])).toEqual([]);
    expect(t.run("addLines", b, [line(item.id, 2)])).toEqual([item.name]);
    expect(t.order(b).lines[0].qty).toBe(1);
    t.run("setQty", a, t.order(a).lines[0].id, 0);
    expect(t.s.items.find((i) => i.id === item.id)!.stock).toBe(2);
  });
});

describe("the trading day", () => {
  it("keeps a sale made offline after someone else closed the day", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    t.run("closeDay", 0, t.manager);
    const o = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
    t.run("addLines", o, [line(plainItem(t).id)]);
    expect(t.order(o).dayId).toBe(t.s.days[0].id);
    t.run("openDay", 0, t.manager, true);
    expect(t.order(o).dayId).toBe(t.s.days[1].id);
    expect(t.order(o).number).toBe(1);
  });

  it("opens one day when two devices open it together", () => {
    const t = till();
    t.run("openDay", 100, t.manager, true);
    t.run("openDay", 200, t.manager, true);
    expect(t.s.days).toHaveLength(1);
  });

  it("files days after two weeks of trading and keeps what guests have spent", () => {
    const t = till();
    for (let i = 0; i < 16; i++) {
      t.run("openDay", 0, t.manager, true);
      const o = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
      t.run("addLines", o, [line(plainItem(t).id)]);
      t.run("patchOrder", o, { customer: { name: "Jo", phone: "07700900111", address: "" } });
      t.run("addPayment", o, { method: "card", amount: computeTotals(t.order(o)).total, tip: 0, tendered: null, by: t.manager });
      t.run("closeDay", 0, t.manager);
      t.later(DAY);
    }
    expect(oldDays(t.s)).toHaveLength(0); // each opening files what has become old
    t.run("openDay", 0, t.manager, true);
    expect(t.s.days).toHaveLength(14);
    const each = plainItem(t).price;
    const live = t.s.orders.filter((o) => o.status === "paid").length;
    expect(live + t.s.guests[0].past!.visits).toBe(16);
    expect(t.s.guests[0].past!.spent).toBe(each * t.s.guests[0].past!.visits);
    expect(t.s.days[t.s.days.length - 1].number).toBe(17);
  });

  it("keeps every day on a device that works alone", () => {
    const t = till();
    for (let i = 0; i < 20; i++) {
      t.run("openDay", 0, t.manager, false);
      t.run("closeDay", 0, t.manager);
    }
    expect(t.s.days).toHaveLength(20);
  });
});

describe("orders from guests' phones", () => {
  const ask = (t: ReturnType<typeof till>, over: object = {}) => ({ id: "guest1", tableId: t.s.tables[0].id, name: "", phone: "", allergy: "", note: "", readyBy: null, lines: [line(plainItem(t).id, 2)], ...over });

  it("waits for staff, then joins the table's bill and goes to the kitchen", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const o = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[0].id, guests: 3 }, t.manager)!;
    t.run("guestOrder", ask(t));
    expect(t.s.tickets).toHaveLength(0);
    expect(t.run("acceptGuestOrder", "guest1", t.manager)).toEqual({ orderId: o, short: [] });
    expect(t.run("acceptGuestOrder", "guest1", t.manager)).toBeNull();
    expect(t.order(o).lines[0].qty).toBe(2);
    expect(t.s.tickets).toHaveLength(1);
  });

  it("goes straight to the kitchen when chosen, but never with an allergy", () => {
    const t = till();
    t.run("updateSettings", { guestAuto: true });
    t.run("openDay", 0, t.manager, true);
    t.run("guestOrder", ask(t));
    expect(t.s.guestOrders[0].status).toBe("accepted");
    t.run("guestOrder", ask(t, { id: "guest2", allergy: "nuts" }));
    expect(t.s.guestOrders[1].status).toBe("waiting");
  });

  it("says no by itself when everything asked for has sold out, and leaves no empty order behind", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    t.run("guestOrder", ask(t));
    t.run("setOnSale", plainItem(t).id, false);
    expect(t.run("acceptGuestOrder", "guest1", t.manager)).toBeNull();
    expect(t.s.guestOrders[0]).toMatchObject({ status: "declined" });
    expect(t.s.guestOrders[0].reason).toContain("Sold out");
    expect(t.s.orders).toHaveLength(0);
  });
});

describe("guests and privacy", () => {
  it("takes a deleted guest's name and number off past orders too", () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const o = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
    t.run("addLines", o, [line(plainItem(t).id)]);
    t.run("patchOrder", o, { customer: { name: "Jo Smith", phone: "07700900111", address: "1 Road" } });
    t.run("addPayment", o, { method: "card", amount: computeTotals(t.order(o)).total, tip: 0, tendered: null, by: t.manager });
    t.run("deleteGuest", t.s.guests[0].id);
    expect(JSON.stringify(t.s)).not.toContain("07700900111");
  });
});
