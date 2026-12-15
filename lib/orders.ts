import type {
  Category,
  Item,
  LineMod,
  ModifierGroup,
  Order,
  OrderLine,
  OrderType,
  Pricing,
  Settings,
  Table,
  Ticket,
} from "./types";

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

export function uid(len = 10): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

export function pricingFrom(s: Settings): Pricing {
  return {
    currency: s.currency,
    locale: s.locale,
    taxInclusive: s.taxInclusive,
    taxLabel: s.taxLabel,
    taxSplit: s.taxSplit,
    serviceRate: s.serviceRate,
    serviceTaxable: s.serviceTaxable,
    serviceLabel: s.serviceLabel,
    roundingUnit: s.roundingUnit,
    defaultRates: [s.taxRate, s.takeawayTaxRate ?? s.taxRate],
  };
}

/** Eat-in and takeaway tax rates for a category, falling back to the business defaults. */
export function ratesFor(cat: Category | undefined, s: Settings): [number, number] {
  const dine = cat?.taxRate ?? s.taxRate;
  const away = cat?.takeawayTaxRate ?? s.takeawayTaxRate ?? cat?.taxRate ?? s.taxRate;
  return [dine, away];
}

export function modsFor(item: Item, groups: ModifierGroup[], optionIds: string[]): LineMod[] {
  const mine = groups.filter((g) => item.modifierGroupIds.includes(g.id));
  const mods: LineMod[] = [];
  for (const g of mine) {
    for (const o of g.options) {
      if (optionIds.includes(o.id)) mods.push({ id: o.id, name: o.name, price: o.price });
    }
  }
  return mods;
}

export function makeLine(args: {
  item: Item;
  category: Category | undefined;
  settings: Settings;
  mods: LineMod[];
  note?: string;
  qty?: number;
}): OrderLine {
  const { item, category, settings } = args;
  return {
    id: uid(),
    itemId: item.id,
    name: item.name,
    categoryId: item.categoryId,
    station: category?.station ?? settings.stations[0] ?? "Kitchen",
    unitPrice: item.price,
    qty: Math.max(1, args.qty ?? 1),
    mods: args.mods,
    note: args.note ?? "",
    rates: ratesFor(category, settings),
    allergens: [...item.allergens],
    sentAt: null,
    round: 0,
    voided: null,
    comp: null,
  };
}

/** Two unsent lines with the same item, options and note are the same line. */
export function sameLine(a: OrderLine, itemId: string, mods: LineMod[], note: string): boolean {
  if (a.sentAt || a.voided || a.comp || a.itemId !== itemId || a.note !== note) return false;
  const x = a.mods.map((m) => m.id).sort().join();
  const y = mods.map((m) => m.id).sort().join();
  return x === y;
}

export const TYPE_LABEL: Record<OrderType, string> = {
  "dine-in": "Eat in",
  takeaway: "Takeaway",
  delivery: "Delivery",
};

export function orderLabel(o: Pick<Order, "type" | "tableId" | "customer" | "number">, tables: Table[]): string {
  if (o.type === "dine-in") {
    const t = tables.find((x) => x.id === o.tableId);
    return t ? `Table ${t.name}` : "Eat in";
  }
  const who = o.customer.name.trim();
  return who ? `${TYPE_LABEL[o.type]} · ${who}` : TYPE_LABEL[o.type];
}

/** Kitchen tickets for the lines being sent now: one ticket per station. */
export function ticketsFor(order: Order, lineIds: string[], label: string, now: number): Ticket[] {
  const lines = order.lines.filter((l) => lineIds.includes(l.id));
  const round = Math.max(0, ...order.lines.map((l) => l.round)) + 1;
  const byStation = new Map<string, OrderLine[]>();
  for (const l of lines) {
    const list = byStation.get(l.station) ?? [];
    list.push(l);
    byStation.set(l.station, list);
  }
  return [...byStation.entries()].map(([station, ls]) => ({
    id: uid(),
    orderId: order.id,
    orderNumber: order.number,
    label,
    station,
    round,
    allergy: order.allergy,
    note: order.note,
    items: ls.map((l) => ({
      lineId: l.id,
      name: l.name,
      qty: l.qty,
      mods: l.mods.map((m) => m.name),
      note: l.note,
      done: false,
      voided: false,
    })),
    createdAt: now,
    status: "new" as const,
    readyAt: null,
  }));
}

/** Words a guest might use for an allergen, so a free-text allergy note can be matched to items. */
const ALLERGY_WORDS: Record<string, string[]> = {
  celery: ["celery", "celeriac"],
  gluten: ["gluten", "wheat", "coeliac", "celiac", "barley", "rye", "oats"],
  crustaceans: ["crustacean", "shellfish", "prawn", "shrimp", "crab", "lobster"],
  eggs: ["egg"],
  fish: ["fish"],
  lupin: ["lupin"],
  milk: ["milk", "dairy", "lactose"],
  molluscs: ["mollusc", "shellfish", "squid", "mussel", "oyster", "clam", "calamari"],
  mustard: ["mustard"],
  nuts: ["nut", "almond", "cashew", "walnut", "hazelnut", "pecan", "pistachio"],
  peanuts: ["peanut", "groundnut"],
  sesame: ["sesame"],
  soya: ["soy", "soya"],
  sulphites: ["sulphite", "sulfite"],
};

/** Allergens named in a free-text allergy note, e.g. "nut allergy, no dairy" gives nuts and milk. */
export function allergensIn(note: string): string[] {
  const text = note.toLowerCase();
  if (!text.trim()) return [];
  const found: string[] = [];
  for (const [allergen, words] of Object.entries(ALLERGY_WORDS)) {
    // Words that contain another allergen's word without meaning it: "peanut" holds "nut",
    // "shellfish" holds "fish". Remove them before matching that allergen.
    let hay = text;
    if (allergen === "nuts") hay = hay.replace(/peanuts?|groundnuts?|coconuts?|nutmeg|doughnuts?|donuts?/g, " ");
    if (allergen === "fish") hay = hay.replace(/shellfish/g, " ");
    if (words.some((w) => hay.includes(w))) found.push(allergen);
  }
  return found;
}

export function elapsedMin(from: number, now: number): number {
  return Math.max(0, Math.floor((now - from) / 60000));
}

export function clock(ts: number, locale: string): string {
  return new Date(ts).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}
