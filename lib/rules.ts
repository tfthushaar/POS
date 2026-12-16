import { current, isDraft, produce } from "immer";
import { rescale } from "./money";
import { pickUp } from "./demo";
import { courseToFire, makeLine, missingChoices, modsFor, orderLabel, pricingFrom, sameLine, samePhone, seated, soldOut, takenTables, ticketsFor } from "./orders";
import { regionByCode } from "./regions";
import { computeTotals } from "./totals";
import type {
  Allergen,
  Audit,
  Booking,
  Category,
  Customer,
  Discount,
  Guest,
  GuestCall,
  GuestOrder,
  Item,
  LinePart,
  ModifierGroup,
  Order,
  OrderLine,
  OrderType,
  Payment,
  PosData,
  Refund,
  RegionCode,
  Settings,
  Staff,
  Table,
} from "./types";

// What every action does to the restaurant's data. The till runs these the moment someone taps; the
// server and every other device then run the same ones in the same order, so all of them end up with the
// same data. For that to hold a rule may use only its arguments and `x`: never the clock, chance, or
// anything about the device it runs on.

/** One action, as it is stored and sent between devices. */
export interface Op {
  id: string;
  at: number;
  kind: RuleName;
  args: unknown[];
}

interface Ctx {
  now: number;
  uid: () => string;
}

export interface NewLine {
  itemId: string;
  optionIds: string[];
  note: string;
  qty: number;
}

export interface ImportedCategory {
  name: string;
  station: string;
  course: number;
  items: { name: string; price: number; allergens: Allergen[] }[];
}

export type OrderPatch = Partial<{
  type: OrderType;
  tableId: string | null;
  guests: number;
  customer: Customer;
  allergy: string;
  note: string;
  service: boolean;
  readyBy: number | null;
}>;

/** The staff id on an order nobody on the team took: guests sent it from their own phone. */
export const BY_GUEST = "guest";

/* ---------- finding things ---------- */

/** Where an order lives now: an order joined onto another is found there. */
export function whereIs(s: Pick<PosData, "moved">, id: string): string {
  for (let hops = 0; s.moved[id] && hops < 20; hops++) id = s.moved[id];
  return id;
}

function findOrder(s: PosData, id: string): Order | undefined {
  const at = whereIs(s, id);
  return s.orders.find((o) => o.id === at);
}

function editable(o: Order | undefined): o is Order {
  return !!o && o.status === "open";
}

/** The open order at a table. There is never more than one. */
function atTable(s: PosData, tableId: string | null, except?: string): Order | undefined {
  return tableId ? s.orders.find((o) => o.status === "open" && o.tableId === tableId && o.id !== except) : undefined;
}

/**
 * The trading day new work belongs to. Once the day is closed that is still the last one: a device that
 * was offline may have sold something before it heard.
 */
function tradingDay(s: PosData) {
  return s.days.find((d) => d.id === s.currentDayId) ?? s.days[s.days.length - 1];
}

const plain = <T,>(v: T): T => (isDraft(v) ? current(v) : v) as T;

/* ---------- stock: every change to a counted item passes through these two ---------- */

/** Takes up to `qty` portions; returns how many it could take. */
function takeStock(s: PosData, itemId: string, qty: number): number {
  const item = s.items.find((i) => i.id === itemId);
  if (!item || item.stock == null) return qty;
  const taken = Math.max(0, Math.min(qty, item.stock));
  item.stock -= taken;
  return taken;
}

function returnStock(s: PosData, itemId: string, qty: number) {
  const item = s.items.find((i) => i.id === itemId);
  if (item && item.stock != null && qty > 0) item.stock += qty;
}

/* ---------- money ---------- */

/** Open orders with nothing paid yet follow the current settings; anything with a payment keeps its own. */
function refreshOpenPricing(s: PosData) {
  const pricing = pricingFrom(s.settings);
  for (const o of s.orders) {
    if (o.status === "open" && o.payments.length === 0) o.pricing = { ...pricing };
  }
}

/**
 * After the list of stations changed: one that was given a new name keeps what it cooks, and what a station that is
 * gone cooked goes to the first. Dishes already ordered move too, or no kitchen screen would show them.
 */
function moveStations(s: PosData, was: string[]) {
  const list = s.settings.stations;
  const to = (name: string) => {
    if (list.includes(name)) return name;
    const same = list.length === was.length ? list[was.indexOf(name)] : undefined;
    return same && !was.includes(same) ? same : list[0];
  };
  for (const c of s.categories) c.station = to(c.station);
  for (const t of s.tickets) t.station = to(t.station);
  for (const o of s.orders) if (o.status === "open") for (const l of o.lines) l.station = to(l.station);
}

/** Moves every price in the menu and open orders to a currency with a different number of decimals. */
function rescaleMoney(s: PosData, from: string, to: string) {
  if (from === to) return;
  for (const i of s.items) i.price = rescale(i.price, from, to);
  for (const g of s.modifierGroups) for (const o of g.options) o.price = rescale(o.price, from, to);
  for (const st of s.staff) st.rate = rescale(st.rate, from, to);
  const day = s.days.find((d) => d.id === s.currentDayId);
  if (day) {
    day.float = rescale(day.float, from, to);
    for (const m of day.cashMoves) m.amount = rescale(m.amount, from, to);
  }
  for (const o of s.orders) {
    if (o.status !== "open" || o.payments.length > 0) continue;
    for (const l of o.lines) {
      l.unitPrice = rescale(l.unitPrice, from, to);
      for (const m of l.mods) m.price = rescale(m.price, from, to);
    }
    if (o.discount?.kind === "amount") o.discount.value = rescale(o.discount.value, from, to);
  }
}

/**
 * Every change to what is owed ends here. A bill someone has paid towards closes as soon as nothing is
 * left to pay, whether the last payment did that or an item was taken off.
 */
function settle(o: Order, x: Ctx) {
  o.billPrintedAt = null;
  if (o.status === "open" && o.payments.length > 0 && computeTotals(o).balance <= 0) {
    o.status = "paid";
    o.closedAt = x.now;
  }
}

/* ---------- orders ---------- */

/** Keeps the kitchen tickets of an order in step with its label, allergy, note and promised time. */
function syncTickets(s: PosData, o: Order) {
  const label = orderLabel(o, s.tables);
  for (const t of s.tickets) {
    if (t.orderId !== o.id) continue;
    t.label = label;
    t.orderNumber = o.number;
    t.allergy = o.allergy;
    t.note = o.note;
    t.readyBy = o.readyBy;
  }
}

/** Links an order to a guest record by phone number, creating one the first time. */
function attachGuest(s: PosData, x: Ctx, o: Order) {
  const phone = o.customer.phone.trim();
  if (!phone) {
    o.guestId = null;
    return;
  }
  let g = s.guests.find((y) => samePhone(y.phone, phone));
  if (!g) {
    g = { id: x.uid(), name: o.customer.name.trim(), phone, allergy: o.allergy.trim(), note: "", createdAt: x.now };
    s.guests.push(g);
  } else {
    if (!g.name && o.customer.name.trim()) g.name = o.customer.name.trim();
    if (o.allergy.trim() && !g.allergy) g.allergy = o.allergy.trim();
  }
  o.guestId = g.id;
}

function blankOrder(s: PosData, x: Ctx, init: { type: OrderType; tableId: string | null; guests: number }, by: string): Order | null {
  const d = tradingDay(s);
  if (!d) return null;
  d.orderSeq += 1;
  return {
    id: x.uid(),
    number: d.orderSeq,
    dayId: d.id,
    type: init.type,
    tableId: init.type === "dine-in" ? init.tableId : null,
    guests: Math.max(1, init.guests),
    customer: { name: "", phone: "", address: "" },
    guestId: null,
    bookingId: null,
    readyBy: null,
    allergy: "",
    note: "",
    firedCourse: 0,
    lines: [],
    discount: null,
    service: init.type === "dine-in" && s.settings.serviceDefaultOn && s.settings.serviceRate > 0,
    pricing: pricingFrom(s.settings),
    payments: [],
    refunds: [],
    status: "open",
    voidInfo: null,
    createdAt: x.now,
    closedAt: null,
    staffId: by,
    billPrintedAt: null,
  };
}

/** Moves lines between two open orders, taking their kitchen tickets along. */
function moveLinesIn(s: PosData, x: Ctx, from: Order, to: Order, lineIds: string[]) {
  const moving = from.lines.filter((l) => lineIds.includes(l.id));
  if (!moving.length) return;
  from.lines = from.lines.filter((l) => !lineIds.includes(l.id));
  to.lines.push(...moving);
  to.firedCourse = Math.max(to.firedCourse, from.firedCourse);
  for (const t of [...s.tickets]) {
    if (t.orderId !== from.id) continue;
    const mine = t.items.filter((i) => lineIds.includes(i.lineId));
    if (!mine.length) continue;
    if (mine.length === t.items.length) {
      t.orderId = to.id;
    } else {
      const whole = plain(t);
      s.tickets.push({ ...whole, id: x.uid(), orderId: to.id, items: whole.items.filter((i) => lineIds.includes(i.lineId)) });
      t.items = t.items.filter((i) => !lineIds.includes(i.lineId));
    }
  }
  from.billPrintedAt = null;
  to.billPrintedAt = null;
  syncTickets(s, to);
}

/**
 * Some of a line as a line of its own, so that one of two can be voided, given free, moved or paid for. Asked for
 * all of it, or for no number, it is the line itself. The kitchen's tickets, what a guest sent and what has been
 * paid all follow.
 */
function portion(s: PosData, x: Ctx, o: Order, lineId: string, qty?: number | null): OrderLine | undefined {
  const at = o.lines.findIndex((l) => l.id === lineId);
  const l = o.lines[at];
  const n = Math.round(Number(qty ?? 0));
  if (!l || !(n > 0) || n >= l.qty) return l;
  const id = x.uid();
  l.qty -= n;
  o.lines.splice(at + 1, 0, { ...plain(l), id, qty: n });
  for (const t of s.tickets) {
    const i = t.items.findIndex((y) => y.lineId === lineId);
    if (i < 0) continue;
    t.items[i].qty -= n;
    t.items.splice(i + 1, 0, { ...plain(t.items[i]), lineId: id, qty: n });
  }
  for (const holder of [...s.guestOrders, ...o.payments]) if (holder.lineIds?.includes(lineId)) holder.lineIds.push(id);
  return o.lines[at + 1];
}

function isEmpty(o: Order): boolean {
  return o.status === "open" && o.lines.length === 0 && o.payments.length === 0;
}

/** Takes an order away. `into` is where its lines went, so anything still on its way to it follows. */
function removeOrder(s: PosData, id: string, into?: string) {
  s.orders = s.orders.filter((o) => o.id !== id);
  s.tickets = s.tickets.filter((t) => t.orderId !== id);
  for (const b of s.bookings) if (b.orderId === id) b.orderId = into ?? null;
  for (const g of s.guestOrders) if (g.orderId === id && into) g.orderId = into;
  if (into) s.moved[id] = into;
}

/** Puts items on an order. Returns the lines they went on and the names of anything that ran out. */
function putLines(s: PosData, x: Ctx, o: Order, lines: NewLine[], join: boolean): { lineIds: string[]; short: string[] } {
  const lineIds: string[] = [];
  const short: string[] = [];
  for (const nl of lines) {
    const item = s.items.find((i) => i.id === nl.itemId);
    if (!item || soldOut(item)) {
      if (item) short.push(item.name);
      continue;
    }
    const want = Math.max(1, Math.round(nl.qty));
    const got = takeStock(s, item.id, want);
    if (got < want) short.push(item.name);
    if (got === 0) continue;
    const mods = modsFor(item, s.modifierGroups, nl.optionIds);
    const note = nl.note.trim();
    const existing = join ? o.lines.find((l) => sameLine(l, item.id, mods, note)) : undefined;
    if (existing) {
      existing.qty += got;
      lineIds.push(existing.id);
    } else {
      const line = makeLine({ id: x.uid(), item, category: s.categories.find((c) => c.id === item.categoryId), settings: s.settings, mods, note, qty: got });
      o.lines.push(line);
      lineIds.push(line.id);
    }
  }
  o.billPrintedAt = null;
  return { lineIds, short: [...new Set(short)] };
}

/** Sends lines to the kitchen and returns how many portions went. Nothing goes while one still needs a choice. */
function sendLines(s: PosData, x: Ctx, o: Order, lineIds: string[]): number {
  const sending = o.lines.filter((l) => lineIds.includes(l.id) && !l.sentAt && !l.voided);
  if (!sending.length) return 0;
  if (sending.some((l) => missingChoices(l.itemId, l.mods.map((m) => m.id), s.items, s.modifierGroups).length)) return 0;
  const fired = courseToFire(o, sending, s.tickets, s.settings.coursing);
  o.firedCourse = fired;
  const made = ticketsFor(o, sending.map((l) => l.id), orderLabel(o, s.tables), x.now, fired, s.settings.coursing, x.uid);
  const round = made[0]?.round ?? 1;
  for (const l of sending) {
    l.sentAt = x.now;
    l.round = round;
  }
  s.tickets.push(...made);
  return sending.reduce((n, l) => n + l.qty, 0);
}

/** Adds `b` to what `a` says, unless it already says so. */
function joined(a: string, b: string, by = ", "): string {
  const more = b.trim();
  if (!more || a.toLowerCase().includes(more.toLowerCase())) return a;
  return a.trim() ? `${a}${by}${more}` : more;
}

interface Accepted {
  orderId: string;
  short: string[];
  /** On the bill but not cooking: the menu has changed since, and something now needs a choice. */
  held: boolean;
}

const lacksChoice = (s: PosData, g: Pick<GuestOrder, "lines">) => g.lines.some((l) => missingChoices(l.itemId, l.optionIds, s.items, s.modifierGroups).length > 0);

function acceptGuest(s: PosData, x: Ctx, g: GuestOrder, by: string): Accepted | null {
  let o = atTable(s, g.tableId);
  if (!o) {
    const fresh = blankOrder(s, x, g.tableId ? { type: "dine-in", tableId: g.tableId, guests: 2 } : { type: "takeaway", tableId: null, guests: 1 }, by);
    if (!fresh) return null;
    s.orders.push(fresh);
    o = s.orders[s.orders.length - 1];
  }
  const { lineIds, short } = putLines(s, x, o, g.lines, false);
  g.answeredAt = x.now;
  if (!lineIds.length) {
    if (isEmpty(o) && o.createdAt === x.now) removeOrder(s, o.id);
    g.status = "declined";
    g.reason = short.length ? `Sold out: ${short.join(", ")}` : "No longer on the menu";
    return null;
  }
  o.allergy = joined(o.allergy, g.allergy);
  o.note = joined(o.note, g.note);
  if (!g.tableId) {
    o.customer = { name: g.name, phone: g.phone, address: "" };
    o.readyBy = g.readyBy;
    attachGuest(s, x, o);
  }
  syncTickets(s, o);
  const sent = sendLines(s, x, o, lineIds);
  g.status = "accepted";
  g.reason = short.length ? `Sold out: ${short.join(", ")}` : "";
  g.orderId = o.id;
  g.lineIds = lineIds;
  return { orderId: o.id, short, held: sent === 0 };
}

/* ---------- lists with whole records in them ---------- */

/**
 * Saves a record. `keys` are the fields that were changed, so two people editing different things about the
 * same dish both keep their change. Without `keys` the record is new. One deleted meanwhile stays deleted.
 */
function save<T extends { id: string }>(list: T[], value: T, keys: string[] | null) {
  const i = list.findIndex((v) => v.id === value.id);
  if (i < 0) {
    if (!keys) list.push(value);
    return;
  }
  for (const k of keys ?? Object.keys(value)) (list[i] as Record<string, unknown>)[k] = (value as Record<string, unknown>)[k];
}

const KEEP_DAYS = 14;
const BOOKING_MS = 60 * 86400_000;

/** Days old enough to be filed away: all but the latest two weeks of trading. */
export function oldDays(s: Pick<PosData, "days" | "currentDayId">): string[] {
  return s.days
    .slice(0, -KEEP_DAYS)
    .filter((d) => d.closedAt && d.id !== s.currentDayId)
    .map((d) => d.id);
}

/** Tax rates a country sets for what a station makes, like alcohol from the bar. */
function regionRates(s: PosData, station: string): { taxRate: number | null; takeawayTaxRate: number | null } {
  const over = regionByCode(s.settings.region)?.stationRates?.[station];
  return { taxRate: over ? over[0] : null, takeawayTaxRate: over ? over[1] : null };
}

/* ---------- the rules ---------- */

export const rules = {
  /** `file` drops days older than two weeks. Only set where the server keeps a copy of them. */
  openDay(s: PosData, x: Ctx, float: number, by: string, file: boolean): void {
    if (s.currentDayId) return;
    const id = x.uid();
    const number = (s.days[s.days.length - 1]?.number ?? 0) + 1;
    s.days.push({ id, number, openedAt: x.now, openedBy: by, float, cashMoves: [], orderSeq: 0, closedAt: null, closedBy: null, counted: null });
    s.currentDayId = id;
    // Nothing can still be on its way to an order that is no longer kept.
    const kept = new Set(s.orders.map((o) => o.id));
    for (const from of Object.keys(s.moved)) if (!kept.has(whereIs(s, from))) delete s.moved[from];
    // An order still open from before (a device was offline at closing time) is today's to settle.
    const day = s.days[s.days.length - 1];
    for (const o of s.orders) {
      if (o.status !== "open") continue;
      o.dayId = id;
      o.number = ++day.orderSeq;
      syncTickets(s, o);
    }
    if (!file) return;
    const old = new Set(oldDays(s));
    if (!old.size) return;
    for (const o of s.orders) {
      if (!old.has(o.dayId) || !o.guestId || o.status !== "paid") continue;
      const g = s.guests.find((y) => y.id === o.guestId);
      if (g) g.past = { visits: (g.past?.visits ?? 0) + 1, spent: (g.past?.spent ?? 0) + computeTotals(o).total, last: Math.max(g.past?.last ?? 0, o.closedAt ?? o.createdAt) };
    }
    s.orders = s.orders.filter((o) => !old.has(o.dayId));
    s.days = s.days.filter((d) => !old.has(d.id));
    // Names and numbers on old bookings have no more use, so they are not kept.
    s.bookings = s.bookings.filter((b) => b.at > x.now - BOOKING_MS);
  },

  closeDay(s: PosData, x: Ctx, counted: number, by: string): void {
    const day = s.days.find((d) => d.id === s.currentDayId);
    if (!day) return;
    for (const o of s.orders.filter((y) => y.status === "open" && y.lines.length === 0)) removeOrder(s, o.id);
    day.closedAt = x.now;
    day.closedBy = by;
    day.counted = counted;
    s.currentDayId = null;
    // The kitchen starts tomorrow with a clear screen, except for anything still open.
    const open = new Set(s.orders.filter((o) => o.status === "open").map((o) => o.id));
    s.tickets = s.tickets.filter((t) => open.has(t.orderId));
    s.guestOrders = s.guestOrders.filter((g) => g.orderId && open.has(g.orderId));
    s.guestCalls = [];
  },

  cashMove(s: PosData, x: Ctx, kind: "in" | "out", amount: number, reason: string, by: string, approvedBy: string | null): void {
    const day = tradingDay(s);
    if (day) day.cashMoves.push({ id: x.uid(), kind, amount, reason, by, approvedBy, at: x.now });
  },

  createOrder(s: PosData, x: Ctx, init: { type: OrderType; tableId: string | null; guests: number }, by: string): string | null {
    const o = blankOrder(s, x, init, by);
    if (!o) return null;
    // Two people seating one table at the same moment share one bill.
    const there = atTable(s, o.tableId);
    if (there) {
      s.moved[o.id] = there.id;
      return there.id;
    }
    s.orders.push(o);
    return o.id;
  },

  /** Removes an order left with nothing on it, unless guests are seated at a table. */
  discardIfEmpty(s: PosData, _x: Ctx, orderId: string): void {
    const o = findOrder(s, orderId);
    if (o && isEmpty(o) && !seated(o)) removeOrder(s, o.id);
  },

  /** Guests left before ordering: removes the empty order so the table is free. */
  freeTable(s: PosData, _x: Ctx, orderId: string): boolean {
    const o = findOrder(s, orderId);
    if (!o || !isEmpty(o)) return false;
    removeOrder(s, o.id);
    return true;
  },

  /** Adds lines; returns the names of items that ran out of stock part way. */
  addLines(s: PosData, x: Ctx, orderId: string, lines: NewLine[]): string[] {
    const o = findOrder(s, orderId);
    return editable(o) ? putLines(s, x, o, lines, true).short : [];
  },

  /** Returns false when stock ran out before reaching `qty`. */
  setQty(s: PosData, _x: Ctx, orderId: string, lineId: string, qty: number): boolean {
    const o = findOrder(s, orderId);
    const l = o?.lines.find((y) => y.id === lineId);
    if (!editable(o) || !l || l.sentAt) return true; // sent lines are voided, not edited
    let ok = true;
    const target = Math.max(0, Math.round(qty));
    if (target > l.qty) {
      const got = takeStock(s, l.itemId, target - l.qty);
      ok = got === target - l.qty;
      l.qty += got;
    } else {
      returnStock(s, l.itemId, l.qty - target);
      l.qty = target;
    }
    if (l.qty === 0) o.lines = o.lines.filter((y) => y.id !== lineId);
    o.billPrintedAt = null;
    return ok;
  },

  editLine(s: PosData, _x: Ctx, orderId: string, lineId: string, optionIds: string[], note: string): void {
    const o = findOrder(s, orderId);
    const l = o?.lines.find((y) => y.id === lineId);
    if (!editable(o) || !l || l.sentAt) return;
    const item = s.items.find((i) => i.id === l.itemId);
    if (item) l.mods = modsFor(item, s.modifierGroups, optionIds);
    l.note = note;
    o.billPrintedAt = null;
  },

  restoreLine(s: PosData, _x: Ctx, orderId: string, line: OrderLine, index: number): void {
    const o = findOrder(s, orderId);
    if (!editable(o) || o.lines.some((l) => l.id === line.id)) return;
    const got = takeStock(s, line.itemId, line.qty);
    if (got === 0) return;
    o.lines.splice(Math.min(index, o.lines.length), 0, { ...line, qty: got });
  },

  /** Undo for clearing or freeing: puts the order back. False when its table has been taken since. */
  restoreOrder(s: PosData, _x: Ctx, order: Order): boolean {
    // Clearing a seated table leaves its empty order in place; anything more has moved on since.
    const at = s.orders.findIndex((o) => o.id === order.id);
    if (at >= 0 && !isEmpty(s.orders[at])) return false;
    if (atTable(s, order.tableId, order.id)) return false;
    const copy: Order = { ...order, lines: [] };
    for (const l of order.lines) {
      const qty = takeStock(s, l.itemId, l.qty);
      if (qty > 0) copy.lines.push({ ...l, qty });
    }
    if (at >= 0) s.orders[at] = copy;
    else s.orders.push(copy);
    return true;
  },

  /** `qty` is for only some of the line. */
  voidLine(s: PosData, x: Ctx, orderId: string, lineId: string, audit: Audit, qty?: number | null): void {
    const o = findOrder(s, orderId);
    const whole = o?.lines.find((y) => y.id === lineId);
    if (!editable(o) || !whole || !whole.sentAt || whole.voided) return;
    const l = portion(s, x, o, lineId, qty)!;
    l.voided = audit;
    returnStock(s, l.itemId, l.qty);
    for (const t of s.tickets) {
      if (t.orderId !== o.id) continue;
      for (const ti of t.items) if (ti.lineId === l.id) ti.voided = true;
    }
    settle(o, x);
  },

  compLine(s: PosData, x: Ctx, orderId: string, lineId: string, audit: Audit | null, qty?: number | null): void {
    const o = findOrder(s, orderId);
    const whole = o?.lines.find((y) => y.id === lineId);
    if (!editable(o) || !whole || whole.voided) return;
    portion(s, x, o, lineId, qty)!.comp = audit;
    settle(o, x);
  },

  patchOrder(s: PosData, x: Ctx, orderId: string, patch: OrderPatch): void {
    const o = findOrder(s, orderId);
    if (!editable(o)) return;
    const { tableId, ...rest } = patch;
    const typeChanged = rest.type !== undefined && rest.type !== o.type;
    Object.assign(o, rest);
    // Someone else may have been seated there a moment ago. Two bills never share a table.
    if (tableId !== undefined && !atTable(s, tableId, o.id)) o.tableId = tableId;
    if (o.type !== "dine-in") o.tableId = null;
    if (o.type === "dine-in") o.readyBy = null;
    if (typeChanged) o.service = o.type === "dine-in" && s.settings.serviceDefaultOn && o.pricing.serviceRate > 0;
    if (patch.customer !== undefined || patch.allergy !== undefined) attachGuest(s, x, o);
    syncTickets(s, o);
    settle(o, x);
  },

  setDiscount(s: PosData, x: Ctx, orderId: string, d: Discount | null): void {
    const o = findOrder(s, orderId);
    if (!editable(o)) return;
    o.discount = d;
    settle(o, x);
  },

  send(s: PosData, x: Ctx, orderId: string, lineIds: string[]): number {
    const o = findOrder(s, orderId);
    return editable(o) ? sendLines(s, x, o, lineIds) : 0;
  },

  /** Tells the kitchen to start every held course up to `course`. */
  fire(s: PosData, x: Ctx, orderId: string, course: number): void {
    const o = findOrder(s, orderId);
    if (!editable(o)) return;
    o.firedCourse = Math.max(o.firedCourse, course);
    for (const t of s.tickets) {
      if (t.orderId === o.id && t.status === "held" && t.course <= course) {
        t.status = "new";
        t.createdAt = x.now;
      }
    }
  },

  /** `qty` moves only some of a single line. */
  moveLines(s: PosData, x: Ctx, fromId: string, lineIds: string[], toId: string, qty?: number | null): boolean {
    const from = findOrder(s, fromId);
    const to = findOrder(s, toId);
    if (!editable(from) || !editable(to) || from.id === to.id || from.payments.length) return false;
    const part = lineIds.length === 1 ? portion(s, x, from, lineIds[0], qty) : undefined;
    moveLinesIn(s, x, from, to, part ? [part.id] : lineIds);
    if (from.lines.length === 0) removeOrder(s, from.id, to.id);
    return true;
  },

  mergeInto(s: PosData, x: Ctx, fromId: string, toId: string): boolean {
    const from = findOrder(s, fromId);
    const to = findOrder(s, toId);
    if (!editable(from) || !editable(to) || from.id === to.id || from.payments.length) return false;
    moveLinesIn(s, x, from, to, from.lines.map((l) => l.id));
    to.guests += from.guests;
    to.allergy = joined(to.allergy, from.allergy, "; ");
    to.note = joined(to.note, from.note, "; ");
    syncTickets(s, to);
    removeOrder(s, from.id, to.id);
    return true;
  },

  markBillPrinted(s: PosData, x: Ctx, orderId: string): void {
    const o = findOrder(s, orderId);
    if (!editable(o)) return;
    o.billPrintedAt = x.now;
    s.guestCalls = s.guestCalls.filter((c) => !(c.kind === "bill" && c.tableId === o.tableId));
  },

  /**
   * Money that has been taken is always recorded, even if the bill was paid or voided on another device a
   * moment before. It can then be seen and refunded; leaving it out would make the drawer wrong.
   * `parts` is what it was for, when the bill is split by item: one of two colas becomes a line of its own.
   */
  addPayment(s: PosData, x: Ctx, orderId: string, p: Omit<Payment, "id" | "at"> & { parts?: LinePart[] }): void {
    const o = findOrder(s, orderId);
    if (!o) return;
    const { parts, ...paid } = p;
    const lineIds = parts?.flatMap((y) => portion(s, x, o, y.lineId, y.qty)?.id ?? []);
    o.payments.push({ ...paid, ...(lineIds?.length ? { lineIds } : {}), id: x.uid(), at: x.now });
    if (o.status === "void") {
      o.status = "paid";
      o.closedAt = x.now;
    }
    settle(o, x);
  },

  /** Closes a bill that comes to nothing, because everything on it was given free. */
  closeFree(s: PosData, x: Ctx, orderId: string): boolean {
    const o = findOrder(s, orderId);
    if (!editable(o) || !o.lines.length || computeTotals(o).balance > 0) return false;
    o.status = "paid";
    o.closedAt = x.now;
    return true;
  },

  voidOrder(s: PosData, x: Ctx, orderId: string, audit: Audit): void {
    const o = findOrder(s, orderId);
    if (!editable(o) || o.payments.length > 0) return;
    for (const l of o.lines) if (!l.voided) returnStock(s, l.itemId, l.qty);
    o.status = "void";
    o.voidInfo = audit;
    o.closedAt = x.now;
    for (const t of s.tickets) {
      if (t.orderId !== o.id) continue;
      for (const ti of t.items) ti.voided = true;
    }
  },

  /** Money back on a paid order. Needs an open day, because the refund belongs to the day it is given. */
  refund(s: PosData, x: Ctx, orderId: string, r: Omit<Refund, "id" | "at" | "dayId">): boolean {
    const o = findOrder(s, orderId);
    if (!o || o.status !== "paid" || !s.currentDayId) return false;
    const t = computeTotals(o);
    const amount = Math.max(0, Math.min(r.amount, t.paid + t.tip - t.refunded));
    if (amount <= 0) return false;
    o.refunds.push({ ...r, amount, id: x.uid(), at: x.now, dayId: s.currentDayId });
    return true;
  },

  /* kitchen */

  markItem(s: PosData, _x: Ctx, ticketId: string, lineId: string, done: boolean): void {
    const t = s.tickets.find((y) => y.id === ticketId);
    const it = t?.items.find((y) => y.lineId === lineId);
    if (t && t.status === "new" && it && !it.voided) it.done = done;
  },

  setTicketStatus(s: PosData, x: Ctx, ticketId: string, status: "new" | "ready" | "served"): void {
    const t = s.tickets.find((y) => y.id === ticketId);
    if (!t || t.status === "held" || t.status === status) return;
    t.status = status;
    if (status === "ready") {
      t.readyAt = x.now;
      for (const i of t.items) i.done = true;
    }
    if (status === "new") t.readyAt = null;
  },

  /* menu */

  saveCategory(s: PosData, _x: Ctx, c: Category, keys: string[] | null): void {
    save(s.categories, c, keys);
  },

  deleteCategory(s: PosData, _x: Ctx, id: string): void {
    s.categories = s.categories.filter((c) => c.id !== id);
    s.items = s.items.filter((i) => i.categoryId !== id);
  },

  saveItem(s: PosData, _x: Ctx, i: Item, keys: string[] | null): void {
    save(s.items, i, keys);
  },

  deleteItem(s: PosData, _x: Ctx, id: string): void {
    s.items = s.items.filter((i) => i.id !== id);
  },

  setOnSale(s: PosData, _x: Ctx, id: string, on: boolean): void {
    const i = s.items.find((y) => y.id === id);
    if (!i) return;
    i.available = on;
    // Back on sale after being counted down to nothing: it is no longer counted.
    if (on && i.stock === 0) i.stock = null;
  },

  saveGroup(s: PosData, _x: Ctx, g: ModifierGroup, keys: string[] | null): void {
    save(s.modifierGroups, g, keys);
  },

  deleteGroup(s: PosData, _x: Ctx, id: string): void {
    s.modifierGroups = s.modifierGroups.filter((g) => g.id !== id);
    for (const i of s.items) if (i.modifierGroupIds.includes(id)) i.modifierGroupIds = i.modifierGroupIds.filter((g) => g !== id);
  },

  importMenu(s: PosData, x: Ctx, cats: ImportedCategory[], replace: boolean): void {
    if (replace) {
      s.categories = [];
      s.items = [];
    }
    for (const c of cats) {
      const name = c.name.trim() || "Menu";
      let cat = s.categories.find((y) => y.name.toLowerCase() === name.toLowerCase());
      if (!cat) {
        const station = s.settings.stations.includes(c.station) ? c.station : s.settings.stations[0];
        cat = { id: x.uid(), name, station, course: Math.max(0, Math.min(3, Math.round(c.course))), ...regionRates(s, station) };
        s.categories.push(cat);
      }
      for (const it of c.items) {
        const itemName = it.name.trim();
        if (!itemName) continue;
        const exists = s.items.find((y) => y.categoryId === cat.id && y.name.toLowerCase() === itemName.toLowerCase());
        if (exists) {
          if (it.price > 0) exists.price = it.price; // a dish pasted without a price keeps the one it has
          // An import never takes allergen information away; it can only add to it.
          exists.allergens = [...new Set([...exists.allergens, ...it.allergens])];
        } else {
          s.items.push({ id: x.uid(), name: itemName, price: it.price, categoryId: cat.id, available: true, stock: null, allergens: it.allergens, modifierGroupIds: [] });
        }
      }
    }
  },

  /* tables and people */

  saveTable(s: PosData, _x: Ctx, t: Table, keys: string[] | null): void {
    save(s.tables, t, keys);
    const o = atTable(s, t.id);
    if (o) syncTickets(s, o);
  },

  deleteTable(s: PosData, _x: Ctx, id: string): void {
    if (takenTables(s.orders, s.guestOrders).has(id)) return;
    s.tables = s.tables.filter((t) => t.id !== id);
    for (const b of s.bookings) if (b.tableId === id) b.tableId = null;
    s.guestCalls = s.guestCalls.filter((c) => c.tableId !== id);
  },

  saveStaff(s: PosData, _x: Ctx, st: Staff, keys: string[] | null): void {
    save(s.staff, st, keys);
  },

  deleteStaff(s: PosData, x: Ctx, id: string): void {
    const managers = s.staff.filter((y) => y.role === "manager");
    if (managers.length === 1 && managers[0].id === id) return; // never lock everyone out
    s.staff = s.staff.filter((y) => y.id !== id);
    for (const sh of s.shifts) if (sh.staffId === id && sh.end == null) sh.end = x.now;
  },

  clockTo(s: PosData, x: Ctx, staffId: string, dir: "in" | "out"): void {
    const open = s.shifts.find((y) => y.staffId === staffId && y.end == null);
    if (dir === "out" && open) open.end = x.now;
    if (dir === "in" && !open) s.shifts.push({ id: x.uid(), staffId, start: x.now, end: null });
  },

  /** Puts right a time someone forgot, or got wrong. `end` is null while they are still working. */
  saveShift(s: PosData, _x: Ctx, id: string, start: number, end: number | null): void {
    const sh = s.shifts.find((y) => y.id === id);
    if (!sh || (end !== null && end < start)) return;
    if (end === null && s.shifts.some((y) => y.id !== id && y.staffId === sh.staffId && y.end == null)) return;
    sh.start = start;
    sh.end = end;
  },

  deleteShift(s: PosData, _x: Ctx, id: string): void {
    s.shifts = s.shifts.filter((y) => y.id !== id);
  },

  saveGuest(s: PosData, _x: Ctx, g: Guest, keys: string[] | null): void {
    save(s.guests, g, keys);
  },

  /** Deleting a person means their name and number go everywhere, not only from the guest list. */
  deleteGuest(s: PosData, _x: Ctx, id: string): void {
    const phone = s.guests.find((g) => g.id === id)?.phone ?? "";
    s.guests = s.guests.filter((g) => g.id !== id);
    for (const o of s.orders) {
      if (o.guestId !== id) continue;
      o.guestId = null;
      if (o.status !== "open") o.customer = { name: "", phone: "", address: "" };
    }
    for (const b of s.bookings) {
      const over = b.status !== "booked" && b.status !== "waiting";
      if (phone && over && samePhone(b.phone, phone)) Object.assign(b, { name: "Deleted guest", phone: "", note: "" });
    }
    for (const g of s.guestOrders) {
      if (phone && g.status !== "waiting" && samePhone(g.phone, phone)) Object.assign(g, { name: "", phone: "", allergy: "", note: "" });
    }
  },

  /* bookings */

  saveBooking(s: PosData, x: Ctx, b: Booking, keys: string[] | null): void {
    save(s.bookings, b, keys);
    if (b.phone.trim() && !s.guests.some((g) => samePhone(g.phone, b.phone))) {
      s.guests.push({ id: x.uid(), name: b.name.trim(), phone: b.phone.trim(), allergy: "", note: "", createdAt: x.now });
    }
  },

  setBookingStatus(s: PosData, _x: Ctx, id: string, status: Booking["status"]): void {
    const b = s.bookings.find((y) => y.id === id);
    if (b) b.status = status;
  },

  /** Seats a booking or waitlist party at a table; returns the new order id. */
  seatBooking(s: PosData, x: Ctx, id: string, tableId: string, by: string): string | null {
    const b = s.bookings.find((y) => y.id === id);
    if (!b || (b.status !== "booked" && b.status !== "waiting")) return null;
    if (atTable(s, tableId)) return null;
    const fresh = blankOrder(s, x, { type: "dine-in", tableId, guests: b.size }, by);
    if (!fresh) return null;
    s.orders.push(fresh);
    const o = s.orders[s.orders.length - 1];
    o.customer = { name: b.name, phone: b.phone, address: "" };
    o.bookingId = b.id;
    o.note = b.note;
    const guest = b.phone.trim() ? s.guests.find((g) => samePhone(g.phone, b.phone)) : undefined;
    if (guest?.allergy) o.allergy = guest.allergy;
    attachGuest(s, x, o);
    b.status = "seated";
    b.tableId = tableId;
    b.orderId = o.id;
    return o.id;
  },

  /* orders guests send from their own phones */

  guestOrder(s: PosData, x: Ctx, g: Pick<GuestOrder, "id" | "tableId" | "name" | "phone" | "allergy" | "note" | "readyBy" | "lines">): void {
    if (s.guestOrders.some((y) => y.id === g.id)) return;
    s.guestOrders.push({ ...g, at: x.now, status: "waiting", reason: "", answeredAt: null, orderId: null, lineIds: [] });
    const mine = s.guestOrders[s.guestOrders.length - 1];
    // An allergy is always read by a person before anything is cooked.
    if (s.settings.guestAuto && s.currentDayId && !g.allergy.trim() && !lacksChoice(s, g)) acceptGuest(s, x, mine, BY_GUEST);
  },

  acceptGuestOrder(s: PosData, x: Ctx, id: string, by: string): Accepted | null {
    const g = s.guestOrders.find((y) => y.id === id);
    return g && g.status === "waiting" ? acceptGuest(s, x, g, by) : null;
  },

  declineGuestOrder(s: PosData, x: Ctx, id: string, reason: string): void {
    const g = s.guestOrders.find((y) => y.id === id);
    if (!g || g.status !== "waiting") return;
    g.status = "declined";
    g.reason = reason;
    g.answeredAt = x.now;
  },

  guestCall(s: PosData, x: Ctx, tableId: string, kind: GuestCall["kind"]): void {
    if (!s.tables.some((t) => t.id === tableId) || s.guestCalls.some((c) => c.tableId === tableId && c.kind === kind)) return;
    s.guestCalls.push({ id: x.uid(), tableId, kind, at: x.now });
  },

  answerCall(s: PosData, _x: Ctx, id: string): void {
    s.guestCalls = s.guestCalls.filter((c) => c.id !== id);
  },

  /** Only for the made-up restaurant: its evening waits while nobody is there. Doing it twice changes nothing more. */
  pickUp(s: PosData, x: Ctx): void {
    const was = plain(s);
    const next = was.settings.demo ? pickUp(was, x.now) : was;
    if (next !== was) Object.assign(s, next);
  },

  /* settings */

  updateSettings(s: PosData, _x: Ctx, patch: Partial<Settings>): void {
    const from = s.settings.currency;
    const stations = s.settings.stations;
    Object.assign(s.settings, patch);
    if (patch.currency) rescaleMoney(s, from, patch.currency);
    if (patch.stations) moveStations(s, stations);
    refreshOpenPricing(s);
  },

  applyRegion(s: PosData, _x: Ctx, code: RegionCode): void {
    const r = regionByCode(code);
    if (!r) {
      s.settings.region = "custom";
      return;
    }
    const from = s.settings.currency;
    const before = regionByCode(s.settings.region);
    if (s.settings.region !== code) {
      // A tax number belongs to one country, so it never carries over to another.
      s.settings.taxId = "";
      // The receipt message follows the country too, unless someone has written their own.
      if (!s.settings.receiptFooter.trim() || s.settings.receiptFooter === before?.footer) s.settings.receiptFooter = r.footer;
    }
    Object.assign(s.settings, r.settings, { region: code });
    rescaleMoney(s, from, r.settings.currency);
    for (const c of s.categories) Object.assign(c, regionRates(s, c.station));
    refreshOpenPricing(s);
  },
};

/* ---------- running them ---------- */

type Rules = typeof rules;
export type RuleName = keyof Rules;
export type RuleArgs<K extends RuleName> = Parameters<Rules[K]> extends [PosData, Ctx, ...infer A] ? A : never;
export type RuleResult<K extends RuleName> = ReturnType<Rules[K]>;

export function isRule(kind: unknown): kind is RuleName {
  return typeof kind === "string" && Object.prototype.hasOwnProperty.call(rules, kind);
}

/**
 * Runs one action. Ids made along the way come from the action's own id, so every device makes the same
 * ones. An action that cannot be run changes nothing, on every device alike.
 */
export function apply(state: PosData, op: Op): { state: PosData; result: unknown } {
  let made = 0;
  const x: Ctx = { now: op.at, uid: () => `${op.id}${(made++).toString(36)}` };
  let result: unknown;
  try {
    const next = produce(state, (draft) => {
      const rule = rules[op.kind] as (s: PosData, x: Ctx, ...args: unknown[]) => unknown;
      const s = draft as PosData;
      const asking = new Set(state.guestCalls.map((c) => c.tableId).filter((t) => atTable(state, t)));
      result = plain(rule(s, x, ...op.args));
      // However a bill left its table (paid, voided, moved, freed), whatever that table was asking for went with it.
      if (asking.size) s.guestCalls = s.guestCalls.filter((c) => !asking.has(c.tableId) || atTable(s, c.tableId));
    });
    return { state: next, result };
  } catch (e) {
    if (process.env.NODE_ENV !== "production") console.error("This action could not be run:", op.kind, e);
    return { state, result: undefined };
  }
}
