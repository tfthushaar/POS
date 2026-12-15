import { describe, expect, it } from "vitest";
import { guestView, readAsk, type GuestAsk } from "@/lib/guest";
import { apply, type Op, type RuleArgs, type RuleName } from "@/lib/rules";
import { createSeed, newRestaurant } from "@/lib/seed";
import type { PosData } from "@/lib/types";

const NOW = Date.UTC(2026, 11, 1, 12);

function open(over: Partial<PosData["settings"]> = {}) {
  const { data, manager } = newRestaurant({ name: "Test", region: "GB", person: "Alex", pin: "7391", tables: 3, menu: "example" });
  let s = data;
  let n = 0;
  const run = <K extends RuleName>(kind: K, ...args: RuleArgs<K>) => {
    const r = apply(s, { id: `op${String(++n).padStart(6, "0")}`, at: NOW + n, kind, args } as Op);
    s = r.state;
    return r.result;
  };
  run("updateSettings", { guestTables: true, guestCollection: true, ...over });
  run("openDay", 0, manager, true);
  return { run, manager, get s() { return s; } };
}

const plain = (s: PosData) => s.items.find((i) => !i.modifierGroupIds.length)!;
const ask = (s: PosData, over: Partial<GuestAsk> = {}): GuestAsk => ({
  id: "a".repeat(24), tableId: s.tables[0].id, name: "", phone: "", allergy: "", note: "", readyBy: null,
  lines: [{ itemId: plain(s).id, optionIds: [], note: "", qty: 1 }], ...over,
});
const error = (r: ReturnType<typeof readAsk>) => ("error" in r ? r.error : "");

describe("what a guest's phone can see", () => {
  it("has the menu and nothing about staff, sales or other guests", () => {
    const d = createSeed(NOW);
    const seen = JSON.stringify(guestView(d, d.tables[2].id, [], NOW));
    expect(seen).toContain("Fish and chips");
    for (const s of d.staff) expect(seen).not.toContain(`"${s.pin}"`);
    for (const secret of ["07700", "Jordan", "Priya", "Sophie", "Nut allergy", "payments", "rate\"", "stock"]) expect(seen).not.toContain(secret);
    expect(guestView(d, "no-such-table", [], NOW)).toBeNull();
  });

  it("follows an order from sent to served", () => {
    const t = open();
    const a = ask(t.s);
    t.run("guestOrder", a);
    const at = () => guestView(t.s, t.s.tables[0].id, [a.id], NOW)!.orders[0];
    expect(at().status).toBe("waiting");
    t.run("acceptGuestOrder", a.id, t.manager);
    expect(at()).toMatchObject({ status: "making", number: 1 });
    t.run("setTicketStatus", t.s.tickets[0].id, "ready");
    expect(at().status).toBe("ready");
    t.run("setTicketStatus", t.s.tickets[0].id, "served");
    expect(at().status).toBe("served");
    expect(guestView(t.s, t.s.tables[0].id, ["b".repeat(24)], NOW)!.orders).toEqual([]);
  });

  it("still follows it after the table is joined onto another", () => {
    const t = open();
    const a = ask(t.s);
    t.run("guestOrder", a);
    t.run("acceptGuestOrder", a.id, t.manager);
    const other = t.run("createOrder", { type: "dine-in", tableId: t.s.tables[1].id, guests: 2 }, t.manager) as string;
    t.run("mergeInto", t.s.guestOrders[0].orderId!, other);
    expect(guestView(t.s, t.s.tables[0].id, [a.id], NOW)!.orders[0].status).toBe("making");
  });
});

describe("checking what a phone sends", () => {
  it("takes a good order and keeps only what it should", () => {
    const t = open();
    const r = readAsk(t.s, { ...ask(t.s), name: "Ignored at a table", extra: "x" }, NOW);
    expect(r).toEqual({ ok: { ...ask(t.s), readyBy: null } });
  });

  it("refuses when ordering is off, the day is closed, or the table is not here", () => {
    const off = open({ guestTables: false });
    expect(error(readAsk(off.s, ask(off.s), NOW))).toMatch(/member of staff/);
    const t = open();
    expect(error(readAsk(t.s, ask(t.s, { tableId: "elsewhere" }), NOW))).toMatch(/Scan the code again/);
    t.run("closeDay", 0, t.manager);
    expect(error(readAsk(t.s, ask(t.s), NOW))).toMatch(/closed/);
  });

  it("checks stock, sold out items and required choices against the menu as it is now", () => {
    const t = open();
    const item = plain(t.s);
    t.run("saveItem", { ...item, stock: 2 }, ["stock"]);
    const line = { itemId: item.id, optionIds: [], note: "", qty: 2 };
    expect("ok" in readAsk(t.s, ask(t.s, { lines: [line] }), NOW)).toBe(true);
    expect(error(readAsk(t.s, ask(t.s, { lines: [line, { ...line, note: "again", qty: 1 }] }), NOW))).toMatch(/only 2 portions/);
    t.run("setOnSale", item.id, false);
    expect(error(readAsk(t.s, ask(t.s, { lines: [line] }), NOW))).toMatch(/sold out/);
    const steak = t.s.items.find((i) => i.name === "Sirloin steak")!;
    expect(error(readAsk(t.s, ask(t.s, { lines: [{ itemId: steak.id, optionIds: [], note: "", qty: 1 }] }), NOW))).toMatch(/Choose cooking/);
  });

  it("never accepts more options from a group than it allows", () => {
    const t = open();
    const steak = t.s.items.find((i) => i.name === "Sirloin steak")!;
    const all = t.s.modifierGroups.flatMap((g) => g.options.map((o) => o.id));
    const r = readAsk(t.s, ask(t.s, { lines: [{ itemId: steak.id, optionIds: all, note: "", qty: 1 }] }), NOW);
    if (!("ok" in r)) throw new Error(r.error);
    for (const g of t.s.modifierGroups.filter((x) => steak.modifierGroupIds.includes(x.id))) {
      expect(g.options.filter((o) => r.ok.lines[0].optionIds.includes(o.id)).length).toBeLessThanOrEqual(g.max);
    }
  });

  it("needs a name, a number and a possible time for collection", () => {
    const t = open();
    const c = { tableId: null, name: "Jo", phone: "07700 900111" };
    expect(error(readAsk(t.s, ask(t.s, { ...c, name: " " }), NOW))).toMatch(/name/);
    expect(error(readAsk(t.s, ask(t.s, { ...c, phone: "12" }), NOW))).toMatch(/phone/);
    const r = readAsk(t.s, ask(t.s, { ...c, readyBy: NOW - 1000 }), NOW);
    expect("ok" in r && r.ok.readyBy).toBe(NOW + t.s.settings.collectionMin * 60_000);
  });

  it("stops a table sending more until staff have answered, and survives nonsense", () => {
    const t = open();
    for (let i = 0; i < 3; i++) t.run("guestOrder", ask(t.s, { id: String(i).repeat(24) }));
    expect(error(readAsk(t.s, ask(t.s), NOW))).toMatch(/not seen/);
    for (const junk of [null, 1, "x", {}, { id: 5 }, { id: "a".repeat(24), lines: "no" }, { id: "a".repeat(24), tableId: t.s.tables[1].id, lines: [null, { itemId: {} }] }]) expect(error(readAsk(t.s, junk, NOW))).not.toBe("");
  });
});
