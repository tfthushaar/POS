import type { Category, GuestOrder, Item, LineMod, ModifierGroup, Order, OrderLine, OrderType, Pricing, Settings, Table, Ticket } from "./types";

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

/**
 * Required choices (like how a steak is cooked) that a line still lacks, by group name.
 * A line missing one does not go to the kitchen.
 */
export function missingChoices(itemId: string, chosen: string[], items: Item[], groups: ModifierGroup[]): string[] {
  const item = items.find((i) => i.id === itemId);
  if (!item) return [];
  return groups
    .filter((g) => item.modifierGroupIds.includes(g.id) && g.min > 0 && g.options.filter((o) => chosen.includes(o.id)).length < g.min)
    .map((g) => g.name);
}

export function makeLine(args: {
  item: Item;
  category: Category | undefined;
  settings: Settings;
  mods: LineMod[];
  note?: string;
  qty?: number;
  id?: string;
}): OrderLine {
  const { item, category, settings } = args;
  return {
    id: args.id ?? uid(),
    itemId: item.id,
    name: item.name,
    categoryId: item.categoryId,
    station: category?.station ?? settings.stations[0] ?? "Kitchen",
    unitPrice: item.price,
    qty: Math.max(1, args.qty ?? 1),
    mods: args.mods,
    note: args.note ?? "",
    rates: ratesFor(category, settings),
    course: category?.course ?? 0,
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

/** Guests sitting at a table. Their order stays open, even with nothing on it, until someone frees the table. */
export function seated(o: Pick<Order, "type" | "tableId">): boolean {
  return o.type === "dine-in" && o.tableId != null;
}

/** One rule for "can this be sold right now": switched off, or counted down to nothing. */
export function soldOut(item: Pick<Item, "available" | "stock">): boolean {
  return !item.available || item.stock === 0;
}

/**
 * Which course the kitchen may start after this send.
 * If nothing is waiting, the lowest course being sent goes now (so a dessert ordered later goes
 * straight away). If something is already held, new courses queue behind it.
 */
export function courseToFire(order: Order, sending: OrderLine[], tickets: Ticket[], coursing: boolean): number {
  if (!coursing) return Math.max(order.firedCourse, 3);
  const holding = tickets.some((t) => t.orderId === order.id && t.status === "held");
  const courses = sending.map((l) => l.course).filter((c) => c > 0);
  if (holding || courses.length === 0) return order.firedCourse;
  return Math.max(order.firedCourse, Math.min(...courses));
}

/**
 * Kitchen tickets for the lines being sent now: one per station, and per course when coursing is on.
 * Courses beyond `fired` are held: the kitchen sees them coming but does not start.
 */
export function ticketsFor(
  order: Order,
  lineIds: string[],
  label: string,
  now: number,
  fired: number,
  coursing: boolean,
  newId: () => string = uid,
): Ticket[] {
  const lines = order.lines.filter((l) => lineIds.includes(l.id));
  const round = Math.max(0, ...order.lines.map((l) => l.round)) + 1;
  const groups = new Map<string, OrderLine[]>();
  for (const l of lines) {
    const course = coursing ? l.course : 0;
    const key = `${l.station}|${course}`;
    const list = groups.get(key) ?? [];
    list.push(l);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => Number(a.split("|")[1]) - Number(b.split("|")[1]))
    .map(([key, ls]) => {
      const course = Number(key.split("|")[1]);
      return {
        id: newId(),
        orderId: order.id,
        orderNumber: order.number,
        label,
        station: ls[0].station,
        round,
        course,
        allergy: order.allergy,
        note: order.note,
        readyBy: order.readyBy,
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
        status: course > fired ? ("held" as const) : ("new" as const),
        readyAt: null,
      };
    });
}

/**
 * Rows that say the same thing as one row, for paper and for the kitchen: two colas paid for by two people are
 * still "2 Cola". `same` gives what has to match, and `all` holds the rows that went into each.
 */
export function together<T extends { qty: number }>(list: T[], same: (row: T) => unknown): (T & { all: T[] })[] {
  const rows = new Map<string, T & { all: T[] }>();
  for (const x of list) {
    const key = JSON.stringify(same(x));
    const row = rows.get(key);
    if (row) {
      row.qty += x.qty;
      row.all.push(x);
    } else rows.set(key, { ...x, all: [x] });
  }
  return [...rows.values()];
}

/** What a kitchen ticket lists. */
export const ticketRows = (t: Ticket) => together(t.items, (i) => [i.name, i.mods, i.note, i.voided, t.status === "new" && i.done]);

/** Words a guest might use for an allergen, so a free-text allergy note can be matched to items. */
const ALLERGY_WORDS: Record<string, string[]> = {
  celery: ["celery", "celeriac"],
  gluten: ["gluten", "wheat", "coeliac", "celiac", "barley", "rye", "oats"],
  crustaceans: ["crustacean", "shellfish", "prawn", "shrimp", "crab", "lobster", "crayfish", "langoustine", "scampi"],
  eggs: ["egg", "mayo"],
  fish: ["fish", "anchov", "salmon", "tuna"],
  lupin: ["lupin"],
  milk: ["milk", "dairy", "lactose", "cheese", "cream", "butter", "yogurt", "yoghurt"],
  molluscs: ["mollusc", "shellfish", "squid", "mussel", "oyster", "clam", "calamari", "scallop", "octopus", "cockle", "whelk"],
  mustard: ["mustard"],
  nuts: ["nut", "almond", "cashew", "walnut", "hazelnut", "pecan", "pistachio", "macadamia"],
  peanuts: ["peanut", "groundnut"],
  sesame: ["sesame"],
  soya: ["soy", "soya"],
  sulphites: ["sulphite", "sulfite"],
};

/**
 * The allergens in an item that the order's allergy note names. Every screen that shows an order line
 * asks this, so a clash is flagged however the line got there.
 */
export function clashes(allergens: readonly string[], allergyNote: string): string[] {
  if (!allergens.length || !allergyNote.trim()) return [];
  const named = allergensIn(allergyNote);
  return allergens.filter((a) => named.includes(a));
}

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
    if (allergen === "fish") hay = hay.replace(/shellfish|crayfish/g, " ");
    if (allergen === "milk") hay = hay.replace(/(peanut|almond|cashew|nut) ?butters?|butternut|butter beans?/g, " ");
    if (allergen === "eggs") hay = hay.replace(/veggies?|eggplants?/g, " ");
    if (allergen === "gluten") hay = hay.replace(/goats?/g, " ");
    if (words.some((w) => hay.includes(w))) found.push(allergen);
  }
  return found;
}

/** Phone numbers compared by their last 9 digits, so "07700 900123" matches "+44 7700 900123". */
export function samePhone(a: string, b: string): boolean {
  const x = a.replace(/\D/g, "").slice(-9);
  const y = b.replace(/\D/g, "").slice(-9);
  return x.length >= 6 && x === y;
}

/** "1 guest", "2 guests". `many` covers words that do not just take an s. */
export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function elapsedMin(from: number, now: number): number {
  return Math.max(0, Math.floor((now - from) / 60000));
}

/** An order a guest sent from table that nobody has answered yet. */
export const sentFrom = (tableId: string, guestOrders: GuestOrder[]) => guestOrders.filter((g) => g.status === "waiting" && g.tableId === tableId);

/** Tables with people at them: an open bill, or an order sent from a phone that is still to be answered. */
export function takenTables(orders: Order[], guestOrders: GuestOrder[]): Set<string> {
  const taken = new Set<string>();
  for (const o of orders) if (o.status === "open" && o.tableId) taken.add(o.tableId);
  for (const g of guestOrders) if (g.status === "waiting" && g.tableId) taken.add(g.tableId);
  return taken;
}

/** What a guest asked for, with today's names and prices. A dish that has since left the menu has no item. */
export function askedFor(g: Pick<GuestOrder, "lines">, items: Item[], groups: ModifierGroup[]) {
  return g.lines.map((l) => {
    const item = items.find((i) => i.id === l.itemId);
    const mods = item ? modsFor(item, groups, l.optionIds) : [];
    return { l, item, mods, price: item ? (item.price + mods.reduce((s, x) => s + x.price, 0)) * l.qty : 0 };
  });
}

/** How long something has taken, short enough for a table on a phone: "38 min", "1h 15m". */
export function lasted(min: number): string {
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${min % 60}m`;
}

export function clock(ts: number, locale: string): string {
  return new Date(ts).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}
