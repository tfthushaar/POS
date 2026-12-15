import { missingChoices, plural, soldOut } from "./orders";
import type { RuleArgs } from "./rules";
import type { GuestOrder, ModifierGroup, PosData, Table } from "./types";

// What a guest's phone may see and do. Everything a guest sees is picked out here field by field, so staff,
// PINs, sales, other guests and other tables can never reach a guest's phone by accident.

export interface GuestItem {
  id: string;
  name: string;
  price: number;
  allergens: string[];
  groupIds: string[];
  soldOut: boolean;
}

export interface GuestProgress {
  id: string;
  status: "waiting" | "declined" | "making" | "ready" | "served" | "cancelled";
  reason: string;
  number: number | null;
  readyBy: number | null;
}

export interface GuestView {
  now: number;
  name: string;
  address: string;
  demo: boolean;
  currency: string;
  locale: string;
  table: { id: string; name: string } | null;
  /** Can an order be sent right now? If not, `why` says it in words a guest understands. */
  ordering: boolean;
  why: string;
  /** Goes to the kitchen without staff looking at it first. Never true for an order with an allergy. */
  direct: boolean;
  collectionMin: number;
  service: string | null; // "Discretionary service 12.5%", when it is added by default
  taxAdded: string | null; // "Sales tax", where prices do not include it
  categories: { id: string; name: string; items: GuestItem[] }[];
  groups: ModifierGroup[];
  orders: GuestProgress[]; // only the ones this phone asked about
  hasBill: boolean;
  calls: ("help" | "bill")[];
}

/** What a phone sends. Nothing in it is trusted. */
export interface GuestAsk {
  id: string;
  tableId: string | null;
  name: string;
  phone: string;
  allergy: string;
  note: string;
  readyBy: number | null;
  lines: { itemId: string; optionIds: string[]; note: string; qty: number }[];
}

export const GUEST_LIMITS = { lines: 40, qty: 20, note: 140, allergy: 200, name: 60, phone: 30, waitingPerTable: 3, waiting: 60 };

const tableOf = (d: PosData, id: string | null): Table | null => (id ? (d.tables.find((t) => t.id === id) ?? null) : null);

/** Why an order cannot be sent from here right now, or "" when it can. */
function closedBecause(d: PosData, tableId: string | null): string {
  if (tableId ? !d.settings.guestTables : !d.settings.guestCollection) return "Please order with a member of staff.";
  if (!d.currentDayId) return "We are closed right now. You can still look at the menu.";
  return "";
}

/** Returns null for a table this restaurant does not have. */
export function guestView(d: PosData, tableId: string | null, ids: string[], now: number): GuestView | null {
  const table = tableOf(d, tableId);
  if (tableId && !table) return null;
  const s = d.settings;
  const why = closedBecause(d, tableId);
  const bill = table ? d.orders.find((o) => o.status === "open" && o.tableId === table.id) : undefined;
  return {
    now,
    name: s.businessName,
    address: s.address,
    demo: !!s.demo,
    currency: s.currency,
    locale: s.locale,
    table: table && { id: table.id, name: table.name },
    ordering: !why,
    why,
    direct: s.guestAuto,
    collectionMin: s.collectionMin,
    service: table && s.serviceDefaultOn && s.serviceRate > 0 ? `${s.serviceLabel} ${s.serviceRate}%` : null,
    taxAdded: s.taxInclusive ? null : s.taxLabel,
    categories: d.categories
      .map((c) => ({
        id: c.id,
        name: c.name,
        items: d.items
          .filter((i) => i.categoryId === c.id)
          .map((i) => ({ id: i.id, name: i.name, price: i.price, allergens: [...i.allergens], groupIds: [...i.modifierGroupIds], soldOut: soldOut(i) })),
      }))
      .filter((c) => c.items.length > 0),
    groups: d.modifierGroups,
    orders: ids.flatMap((id) => {
      const g = d.guestOrders.find((x) => x.id === id);
      return g ? [progress(d, g)] : [];
    }),
    hasBill: !!bill && bill.lines.some((l) => !l.voided),
    calls: table ? d.guestCalls.filter((c) => c.tableId === table.id).map((c) => c.kind) : [],
  };
}

/** Where a guest's order has got to, read off the same tickets the kitchen works from. */
function progress(d: PosData, g: GuestOrder): GuestProgress {
  const base = { id: g.id, reason: g.reason, number: null, readyBy: g.readyBy };
  if (g.status !== "accepted") return { ...base, status: g.status };
  const mine = new Set(g.lineIds);
  const o = d.orders.find((x) => x.lines.some((l) => mine.has(l.id)));
  const lines = o?.lines.filter((l) => mine.has(l.id)) ?? [];
  const at = { ...base, number: o?.number ?? null, readyBy: o ? o.readyBy : g.readyBy };
  if (o && (o.status === "void" || lines.every((l) => l.voided))) return { ...at, status: "cancelled" };
  const tickets = d.tickets.filter((t) => t.items.some((i) => mine.has(i.lineId) && !i.voided));
  if (tickets.some((t) => t.status === "new" || t.status === "held")) return { ...at, status: tickets.some((t) => t.status === "ready") && g.tableId ? "ready" : "making" };
  return { ...at, status: tickets.some((t) => t.status === "ready") ? "ready" : "served" };
}

const words = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Checks what a phone asked for against the menu as it is now. Gives back either what to record, or a
 * sentence for the guest that says what to change.
 */
export function readAsk(d: PosData, raw: unknown, now: number): { ok: RuleArgs<"guestOrder">[0] } | { error: string } {
  const a = (raw ?? {}) as Partial<GuestAsk>;
  const id = typeof a.id === "string" && /^[\w-]{16,40}$/.test(a.id) ? a.id : null;
  const tableId = typeof a.tableId === "string" ? a.tableId : null;
  if (!id || (tableId && !tableOf(d, tableId))) return { error: "Something went wrong. Scan the code again." };
  const closed = closedBecause(d, tableId);
  if (closed) return { error: closed };

  const lines: GuestAsk["lines"] = [];
  const wanted = new Map<string, number>();
  for (const l of (Array.isArray(a.lines) ? a.lines : []).slice(0, GUEST_LIMITS.lines)) {
    const item = d.items.find((i) => i.id === l?.itemId);
    if (!item) return { error: "Something you chose is no longer on the menu. Take it off and send again." };
    if (soldOut(item)) return { error: `${item.name} has just sold out. Take it off and send again.` };
    const qty = Math.max(1, Math.min(GUEST_LIMITS.qty, Math.round(Number(l.qty)) || 1));
    const total = (wanted.get(item.id) ?? 0) + qty;
    wanted.set(item.id, total);
    if (item.stock != null && total > item.stock) return { error: `There ${item.stock === 1 ? "is" : "are"} only ${plural(item.stock, "portion")} of ${item.name} left.` };
    const chosen = (Array.isArray(l.optionIds) ? l.optionIds : []).filter((x): x is string => typeof x === "string");
    // At most as many from each group as the group allows, so nobody gets three milks for the price of one.
    const optionIds = d.modifierGroups.filter((g) => item.modifierGroupIds.includes(g.id)).flatMap((g) => g.options.filter((o) => chosen.includes(o.id)).slice(0, Math.max(1, g.max)).map((o) => o.id));
    const missing = missingChoices(item.id, optionIds, d.items, d.modifierGroups);
    if (missing.length) return { error: `Choose ${missing[0].toLowerCase()} for ${item.name}.` };
    lines.push({ itemId: item.id, optionIds, note: words(l.note, GUEST_LIMITS.note), qty });
  }
  if (!lines.length) return { error: "Choose something from the menu first." };

  const waiting = d.guestOrders.filter((g) => g.status === "waiting" && g.id !== id);
  if (tableId && waiting.filter((g) => g.tableId === tableId).length >= GUEST_LIMITS.waitingPerTable) return { error: "Staff have not seen your last orders yet. Give them a moment." };
  if (waiting.length >= GUEST_LIMITS.waiting) return { error: "The restaurant is very busy. Please order with a member of staff." };

  const name = words(a.name, GUEST_LIMITS.name);
  const phone = words(a.phone, GUEST_LIMITS.phone);
  let readyBy: number | null = null;
  if (!tableId) {
    if (!name) return { error: "Add your name so staff can call you." };
    if (phone.replace(/\D/g, "").length < 7) return { error: "Add a phone number staff can reach you on." };
    const soonest = now + d.settings.collectionMin * 60_000;
    const asked = typeof a.readyBy === "number" && Number.isFinite(a.readyBy) ? Math.round(a.readyBy) : soonest;
    readyBy = Math.min(Math.max(asked, soonest), now + 12 * 3600_000);
  }
  return { ok: { id, tableId, name: tableId ? "" : name, phone: tableId ? "" : phone, allergy: words(a.allergy, GUEST_LIMITS.allergy), note: words(a.note, GUEST_LIMITS.note), readyBy, lines } };
}
