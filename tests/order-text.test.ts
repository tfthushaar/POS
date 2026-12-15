import { describe, expect, it } from "vitest";
import type { OrderMenuItem } from "@/lib/ai-types";
import { readOrderText } from "@/lib/order-text";
import { seedMenu } from "@/lib/seed";

const m = seedMenu();
const menu: OrderMenuItem[] = m.items.map((i) => ({
  id: i.id,
  name: i.name,
  category: "",
  groups: m.modifierGroups.filter((g) => i.modifierGroupIds.includes(g.id)).map((g) => ({ name: g.name, min: g.min, max: g.max, options: g.options })),
}));
const tables = ["1", "2", "3", "4", "5", "6", "7", "Bar"];

function read(text: string, now = "18:40") {
  const { result, sure } = readOrderText({ text, now, menu, tables });
  const lines = result.lines.map((l) => {
    const item = menu.find((i) => i.id === l.itemId)!;
    const opts = l.optionIds.map((o) => item.groups.flatMap((g) => g.options).find((x) => x.id === o)!.name);
    return [`${l.qty} ${item.name}`, ...opts, l.note].filter(Boolean).join(", ");
  });
  return { ...result, lines, sure };
}

describe("orders read on the device", () => {
  it("reads a plain order", () => {
    const r = read("2 fish and chips, a cola and one garlic bread, table 4");
    expect(r.lines).toEqual(["2 Fish and chips", "1 Cola", "1 Garlic bread"]);
    expect(r).toMatchObject({ table: "4", orderType: "dine-in", sure: true });
  });
  it("knows dishes by part of their name when only one fits", () => {
    const r = read("two burgers medium rare with cheese, steak well done with peppercorn, 3 lagers");
    expect(r.lines).toEqual(["2 Beef burger, Medium rare, Cheese", "1 Sirloin steak, Well done, Peppercorn sauce", "3 Lager, pint"]);
    expect(r.sure).toBe(true);
  });
  it("keeps chips apart from fish and chips", () => {
    expect(read("fish & chips and chips").lines).toEqual(["1 Fish and chips", "1 Chips"]);
    expect(read("1 fish n chips no peas, 2x chips").lines).toEqual(["1 Fish and chips, no peas", "2 Chips"]);
  });
  it("reads quantities after the dish", () => {
    expect(read("garlic bread x2, cola x 3").lines).toEqual(["2 Garlic bread", "3 Cola"]);
  });
  it("reads collection details and British times", () => {
    const r = read("3 chips for collection at half 7 for Dan, 07700 900123");
    expect(r).toMatchObject({ lines: ["3 Chips"], orderType: "takeaway", readyAt: "19:30", customerName: "Dan", phone: "07700 900123", sure: true });
    expect(read("chips, takeaway at quarter to 8").readyAt).toBe("19:45");
    expect(read("chips, takeaway in 20 minutes").readyAt).toBe("19:00");
    expect(read("chips, takeaway 12.15", "11:00").readyAt).toBe("12:15");
    expect(read("chips, takeaway at 7pm").readyAt).toBe("19:00");
  });
  it("reads stated allergies", () => {
    expect(read("2 chips, nut allergy")).toMatchObject({ allergy: "nut", sure: true });
    expect(read("2 chips, allergic to sesame")).toMatchObject({ allergy: "sesame", sure: true });
    expect(read("2 chips. I'm coeliac")).toMatchObject({ allergy: "Coeliac", sure: true });
  });
  it("is not sure when anything is unclear, so the AI reads it instead", () => {
    for (const t of [
      "two burgers, one well done, one medium",
      "3 fish and chips, one without peas",
      "2 cokes",
      "a white",
      "vegan sausage roll and chips",
      "2 chips, dairy free please",
      "chips, deliver to 14 Mill Lane",
      "steak and chips, medium rare",
      "can you do something with cheese",
      "",
    ])
      expect(read(t).sure, t).toBe(false);
  });
  it("lists what it could not place", () => {
    expect(read("2 chips and a vegan sausage roll").unmatched).toEqual(["a vegan sausage roll"]);
  });
  it("never takes a dish for a name", () => {
    expect(read("chips for Table 4 and Cola").customerName).toBe("");
  });
});
