import { describe, expect, it } from "vitest";
import { apply, oldDays, type Op, type RuleArgs, type RuleName, type RuleResult } from "@/lib/rules";
import { newRestaurant } from "@/lib/seed";
import { computeTotals, shareOfLines } from "@/lib/totals";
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
    expect(t.run("acceptGuestOrder", "guest1", t.manager)).toEqual({ orderId: o, short: [], held: false });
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

describe("what a table is asking for", () => {
  const calling = () => {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const table = t.s.tables[0].id;
    const o = t.run("createOrder", { type: "dine-in", tableId: table, guests: 2 }, t.manager)!;
    t.run("guestCall", table, "bill");
    t.run("guestCall", table, "help");
    expect(t.s.guestCalls).toHaveLength(2);
    return { t, o, table };
  };
  const audit = (by: string) => ({ reason: "Guest left", by, approvedBy: by, at: T0 });

  it("goes when the bill does, however that happens", () => {
    const a = calling();
    a.t.run("freeTable", a.o);
    expect(a.t.s.guestCalls).toHaveLength(0);

    const b = calling();
    b.t.run("addLines", b.o, [line(plainItem(b.t).id)]);
    b.t.run("voidOrder", b.o, audit(b.t.manager));
    expect(b.t.s.guestCalls).toHaveLength(0);

    const c = calling();
    c.t.run("patchOrder", c.o, { tableId: c.t.s.tables[1].id });
    expect(c.t.s.guestCalls).toHaveLength(0);

    const d = calling();
    d.t.run("addLines", d.o, [line(plainItem(d.t).id)]);
    d.t.run("addPayment", d.o, { method: "card", amount: computeTotals(d.t.order(d.o)).total, tip: 0, tendered: null, by: d.t.manager });
    expect(d.t.s.guestCalls).toHaveLength(0);
  });

  it("stays while the table is still there, with a bill or without", () => {
    const { t, o } = calling();
    t.run("addLines", o, [line(plainItem(t).id)]);
    expect(t.s.guestCalls).toHaveLength(2);
    t.run("guestCall", t.s.tables[2].id, "help");
    t.run("freeTable", "nowhere");
    expect(t.s.guestCalls).toHaveLength(3);
  });
});

describe("a menu that changes while a guest's order waits", () => {
  const changed = (auto: boolean) => {
    const t = till();
    t.run("updateSettings", { guestAuto: auto });
    t.run("openDay", 0, t.manager, true);
    const item = plainItem(t);
    const send = () => t.run("guestOrder", { id: "guest1", tableId: t.s.tables[0].id, name: "", phone: "", allergy: "", note: "", readyBy: null, lines: [line(item.id)] });
    const choose = () => {
      t.run("saveGroup", { id: "g1", name: "Cooking", min: 1, max: 1, options: [{ id: "o1", name: "Rare", price: 0 }] }, null);
      t.run("saveItem", { ...item, modifierGroupIds: ["g1"] }, ["modifierGroupIds"]);
    };
    return { t, send, choose };
  };

  it("tells staff when something accepted still needs a choice before it can be cooked", () => {
    const { t, send, choose } = changed(false);
    send();
    choose();
    expect(t.run("acceptGuestOrder", "guest1", t.manager)).toMatchObject({ held: true });
    expect(t.s.tickets).toHaveLength(0);
  });

  it("does not take such an order by itself", () => {
    const { t, send, choose } = changed(true);
    choose();
    send();
    expect(t.s.guestOrders[0].status).toBe("waiting");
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

describe("kitchen stations", () => {
  /** A bar drink on the way and another not sent yet, before the list of stations changes. */
  function drinks() {
    const t = till();
    t.run("updateSettings", { stations: ["Kitchen", "Bar"] });
    t.run("openDay", 0, t.manager, true);
    const bar = t.s.categories.find((c) => c.station === "Bar")!;
    const drink = t.s.items.find((i) => i.categoryId === bar.id && !i.modifierGroupIds.length)!;
    const o = t.run("createOrder", { type: "takeaway", tableId: null, guests: 1 }, t.manager)!;
    t.run("addLines", o, [line(drink.id)]);
    t.run("send", o, t.order(o).lines.map((l) => l.id));
    t.run("addLines", o, [line(drink.id, 2)]);
    const where = () => new Set([t.s.categories.find((c) => c.id === bar.id)!.station, ...t.s.tickets.map((x) => x.station), ...t.order(o).lines.map((l) => l.station)]);
    return { t, where };
  }

  it("keep what they cook when they get a new name", () => {
    const { t, where } = drinks();
    expect([...where()]).toEqual(["Bar"]);
    t.run("updateSettings", { stations: ["Kitchen", "Drinks"] });
    expect([...where()]).toEqual(["Drinks"]);
  });

  it("stay as they are when the list is put in another order or grows", () => {
    const { t, where } = drinks();
    t.run("updateSettings", { stations: ["Bar", "Kitchen"] });
    t.run("updateSettings", { stations: ["Grill", "Bar", "Kitchen"] });
    expect([...where()]).toEqual(["Bar"]);
  });

  it("hand everything to the first one when they go, dishes already ordered too", () => {
    const { t, where } = drinks();
    t.run("updateSettings", { stations: ["Kitchen"] });
    expect([...where()]).toEqual(["Kitchen"]);
  });
});

describe("pasting a menu over one that is there", () => {
  it("keeps the price of a dish that was pasted without one", () => {
    const t = till();
    const dish = plainItem(t);
    const cat = t.s.categories.find((c) => c.id === dish.categoryId)!;
    const paste = (price: number) => t.run("importMenu", [{ name: cat.name, station: cat.station, course: cat.course, items: [{ name: dish.name, price, allergens: [] }] }], false);
    paste(0);
    expect(t.item(dish.name).price).toBe(dish.price);
    paste(1234);
    expect(t.item(dish.name).price).toBe(1234);
  });
});

describe("some of a line", () => {
  const why = (by: string) => ({ reason: "Test", by, approvedBy: by, at: T0 });
  /** Three of a dish at a table, with the kitchen. */
  function three() {
    const t = till();
    t.run("openDay", 0, t.manager, true);
    const dish = plainItem(t);
    t.run("saveItem", { ...dish, stock: 10 }, ["stock"]);
    const o = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[0].id, guests: 2 }, t.manager)!;
    t.run("addLines", o, [line(dish.id, 3)]);
    t.run("send", o, t.order(o).lines.map((l) => l.id));
    const first = t.order(o).lines[0].id;
    const onTickets = () => t.s.tickets.flatMap((k) => k.items.map((i) => [i.qty, i.voided]));
    return { t, o, dish, first, onTickets };
  }

  it("is voided by itself, on the bill, in stock and in the kitchen", () => {
    const { t, o, dish, first, onTickets } = three();
    const full = computeTotals(t.order(o)).total;
    t.run("voidLine", o, first, why(t.manager), 1);
    expect(t.order(o).lines.map((l) => [l.qty, !!l.voided])).toEqual([[2, false], [1, true]]);
    expect(onTickets()).toEqual([[2, false], [1, true]]);
    expect(t.item(dish.name).stock).toBe(8);
    expect(computeTotals(t.order(o)).total).toBeCloseTo((full * 2) / 3, -1);
  });

  it("means all of it when as many, more or no number is said", () => {
    for (const n of [3, 9, undefined, null]) {
      const { t, o, first } = three();
      t.run("voidLine", o, first, why(t.manager), n);
      expect(t.order(o).lines).toHaveLength(1);
      expect(t.order(o).lines[0].voided).toBeTruthy();
    }
  });

  it("is given free by itself", () => {
    const { t, o, first } = three();
    t.run("compLine", o, first, why(t.manager), 2);
    expect(t.order(o).lines.map((l) => [l.qty, !!l.comp])).toEqual([[1, false], [2, true]]);
  });

  it("moves to another table and takes its part of the ticket along", () => {
    const { t, o, first } = three();
    const b = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[1].id, guests: 1 }, t.manager)!;
    expect(t.run("moveLines", o, [first], b, 1)).toBe(true);
    expect(t.order(o).lines.map((l) => l.qty)).toEqual([2]);
    expect(t.order(b).lines.map((l) => l.qty)).toEqual([1]);
    expect(t.s.tickets.map((k) => [k.orderId === b, k.items.map((i) => i.qty)])).toEqual([[false, [2]], [true, [1]]]);
  });

  it("is paid for by itself, and the last guest settles to the penny", () => {
    const { t, o, first } = three();
    const pay = (parts: { lineId: string; qty: number }[], amount: number) => t.run("addPayment", o, { method: "card", amount, tip: 0, tendered: null, by: t.manager, parts });
    const one = shareOfLines(t.order(o), [{ lineId: first, qty: 1 }]);
    pay([{ lineId: first, qty: 1 }], one);
    const paid = t.order(o).payments[0];
    expect(t.order(o).lines.map((l) => [l.qty, paid.lineIds!.includes(l.id)])).toEqual([[2, false], [1, true]]);
    expect("parts" in paid).toBe(false);
    // Part of what is paid for already stays paid for.
    t.run("voidLine", o, "nothing", why(t.manager), 1);
    pay([{ lineId: first, qty: 2 }], computeTotals(t.order(o)).balance);
    expect(t.order(o).status).toBe("paid");
    expect(computeTotals(t.order(o)).balance).toBe(0);
  });

  it("is never counted twice when two people act on the same dish at once", () => {
    const { t, o, first } = three();
    // Each device saw three and took payment for two: the second finds one left, and the money is all still recorded.
    const part = [{ lineId: first, qty: 2 }];
    const amount = shareOfLines(t.order(o), part);
    const pay = () => t.run("addPayment", o, { method: "cash", amount, tip: 0, tendered: amount, by: t.manager, parts: part });
    pay();
    pay();
    expect(t.order(o).lines.reduce((n, l) => n + l.qty, 0)).toBe(3);
    expect(t.order(o).payments.map((p) => p.amount)).toEqual([amount, amount]);
    expect(new Set(t.order(o).payments.flatMap((p) => p.lineIds)).size).toBe(2);
    expect(t.order(o).status).toBe("paid");
  });

  it("still shows a guest their order as it is", () => {
    const { t, o, first } = three();
    t.run("updateSettings", { guestTables: true });
    t.run("guestOrder", { id: "guest1", tableId: t.s.tables[0].id, name: "", phone: "", allergy: "", note: "", readyBy: null, lines: [line(plainItem(t).id, 2)] });
    t.run("acceptGuestOrder", "guest1", t.manager);
    const theirs = t.s.guestOrders[0].lineIds[0];
    expect(theirs).not.toBe(first);
    t.run("voidLine", o, theirs, why(t.manager), 1);
    expect(t.s.guestOrders[0].lineIds).toHaveLength(2);
  });
});

describe("hours", () => {
  it("are put right, and never left with two open at once", () => {
    const t = till();
    t.run("clockTo", t.manager, "in");
    const a = t.s.shifts[0];
    t.run("saveShift", a.id, a.start - 3600_000, a.start + 3600_000);
    expect(t.s.shifts[0]).toMatchObject({ start: a.start - 3600_000, end: a.start + 3600_000 });
    t.run("saveShift", a.id, a.start, a.start - 1);
    expect(t.s.shifts[0].end).toBe(a.start + 3600_000);
    t.run("clockTo", t.manager, "in");
    t.run("saveShift", a.id, a.start, null);
    expect(t.s.shifts.filter((x) => x.end === null)).toHaveLength(1);
    t.run("deleteShift", a.id);
    expect(t.s.shifts).toHaveLength(1);
  });
});
