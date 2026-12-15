import { describe, expect, it } from "vitest";
import { parseMenuText, splitMenuText } from "@/lib/menu-text";

describe("menus read without AI", () => {
  it("reads headings, prices and where things are made", () => {
    const r = parseMenuText("STARTERS\nSoup of the day ..... 6.50\nMade fresh every morning.\n\nMains\nLamb ₹1,250\nFish 24,50 €\n\nDrinks\nCola £3", ["Kitchen", "Bar"]);
    expect(r.categories.map((c) => [c.name, c.station, c.course, c.items.map((i) => [i.name, i.price])])).toEqual([
      ["Starters", "Kitchen", 1, [["Soup of the day", 6.5]]],
      ["Mains", "Kitchen", 2, [["Lamb", 1250], ["Fish", 24.5]]],
      ["Drinks", "Bar", 0, [["Cola", 3]]],
    ]);
  });
  it("cuts a long menu without losing a line or a heading", () => {
    const cats = ["Starters", "Mains", "Desserts"];
    const text = cats.map((c) => `${c}\n${Array.from({ length: 60 }, (_, i) => `${c} dish number ${i + 1}  ${i + 1}.50`).join("\n")}`).join("\n\n");
    const parts = splitMenuText(text, 900);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.text.length <= 960)).toBe(true);
    const all = parts.flatMap((p) => parseMenuText(p.under ? `${p.under}\n${p.text}` : p.text, ["Kitchen"]).categories);
    for (const c of cats) expect(all.filter((x) => x.name === c).flatMap((x) => x.items)).toHaveLength(60);
  });
});
