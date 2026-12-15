import type { ReadMenuResult } from "./ai-types";

// Reads a pasted menu without AI: a line ending in a price is an item, a short line without one
// starts a new category, and anything else (descriptions, notes) is left out.

const PRICE_AT_END =
  /^(.*?[\p{L}\p{N})])[\s.·…:|/\-–—_]*(?:[£$€₹¥]|rs\.?|inr|gbp|eur|usd|aed|sgd|aud)?\s*(\d{1,3}(?:[,\s]\d{3})+(?:\.\d{1,2})?|\d{1,6}(?:[.,]\d{1,2})?)\s*(?:[£$€₹¥]|eur|kr)?\s*$/iu;

/** "STARTERS" reads as "Starters"; mixed case is left as written. */
function tidy(s: string): string {
  return /\p{Lu}/u.test(s) && s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s;
}

function priceOf(raw: string): number {
  const t = raw.replace(/\s/g, "");
  // "1,200" or "1,200.50" use the comma for thousands; "12,50" uses it as the decimal mark.
  const n = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
}

const DRINKS = /drink|beer|wine|cocktail|spirit|gin|whisk|cider|bar\b|coffee|tea\b|juice|soft|shake|smoothie|beverage/i;
const STARTERS = /starter|small plate|appeti[sz]er|nibble|soup|to share|sharing/i;
const DESSERTS = /dessert|pudding|sweet|cake/i;

/** Guesses where a category is made and which course it is, from its name. */
export function guessCategory(name: string, stations: string[]): { station: string; course: number } {
  const bar = stations.find((s) => /bar|drink/i.test(s));
  if (DRINKS.test(name)) return { station: bar ?? stations[0], course: 0 };
  const kitchen = stations.find((s) => s !== bar) ?? stations[0];
  if (STARTERS.test(name)) return { station: kitchen, course: 1 };
  if (DESSERTS.test(name)) return { station: kitchen, course: 3 };
  return { station: kitchen, course: 2 };
}

export function parseMenuText(text: string, stations: string[]): ReadMenuResult {
  const categories: ReadMenuResult["categories"] = [];
  let current: ReadMenuResult["categories"][number] | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const m = PRICE_AT_END.exec(line);
    if (m && /\p{L}/u.test(m[1])) {
      if (!current) {
        current = { name: "Menu", ...guessCategory("Menu", stations), items: [] };
        categories.push(current);
      }
      current.items.push({ name: tidy(m[1].replace(/[\s.·…:|/\-–—_]+$/u, "")).slice(0, 80), price: priceOf(m[2]), allergens: [] });
      continue;
    }
    const heading = line.replace(/[:\-–—]+$/, "").trim();
    if (heading.length <= 40 && heading.split(" ").length <= 6 && !/[.!?]$/.test(heading) && /\p{L}/u.test(heading)) {
      current = { name: tidy(heading).slice(0, 40), ...guessCategory(heading, stations), items: [] };
      categories.push(current);
    }
  }
  return { categories: categories.filter((c) => c.items.length) };
}
