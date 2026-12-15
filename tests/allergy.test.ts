import { describe, expect, it } from "vitest";
import { allergensIn, clashes } from "@/lib/orders";

describe("reading an allergy note", () => {
  it("finds what is named, in the words guests use", () => {
    expect(allergensIn("nut allergy, no dairy")).toEqual(["milk", "nuts"]);
    expect(allergensIn("Coeliac")).toEqual(["gluten"]);
    expect(allergensIn("shellfish")).toEqual(["crustaceans", "molluscs"]);
    expect(allergensIn("buttermilk, hazelnuts")).toEqual(["milk", "nuts"]);
    expect(allergensIn("cheese, cream, butter")).toEqual(["milk"]);
    expect(allergensIn("scampi")).toEqual(["crustaceans"]);
    expect(allergensIn("eggs and oats")).toEqual(["gluten", "eggs"]);
  });

  it("is not fooled by words that only look like one", () => {
    expect(allergensIn("peanuts")).toEqual(["peanuts"]);
    expect(allergensIn("veggie, no eggplant")).toEqual([]);
    expect(allergensIn("no goats cheese please")).toEqual(["milk"]);
    expect(allergensIn("crayfish")).toEqual(["crustaceans"]);
    expect(allergensIn("peanut butter")).toEqual(["peanuts"]);
    expect(allergensIn("coconut")).toEqual([]);
  });

  it("flags only dishes that contain it", () => {
    expect(clashes(["nuts", "milk"], "nut allergy")).toEqual(["nuts"]);
    expect(clashes(["fish"], "shellfish allergy")).toEqual([]);
    expect(clashes(["nuts"], "")).toEqual([]);
  });
});
