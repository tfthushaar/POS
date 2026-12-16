import { computeTotals, lineUnit } from "./totals";
import { BY_GUEST } from "./rules";
import type { Category, Day, Order, PayMethod, Shift, Staff } from "./types";

export interface HoursRow {
  id: string;
  name: string;
  start: number;
  end: number | null;
  hours: number;
  cost: number;
}

/**
 * Shifts that belong to a trading day: started during it, or in the 12 hours before it opened. One from before
 * the last day closed is that day's, so closing after lunch and opening for dinner counts nobody twice.
 */
export function dayShifts(day: Day, days: Day[], shifts: Shift[], staff: Staff[], now: number): HoursRow[] {
  const until = day.closedAt ?? now;
  const before = Math.max(0, ...days.filter((d) => d.number < day.number).map((d) => d.closedAt ?? 0));
  return shifts
    .filter((s) => s.start >= day.openedAt - 12 * 3600_000 && s.start > before && s.start <= until)
    .sort((a, b) => a.start - b.start)
    .map((s) => {
      const person = staff.find((p) => p.id === s.staffId);
      const hours = Math.max(0, ((s.end ?? now) - s.start) / 3600_000);
      return { id: s.id, name: person?.name ?? "Former staff", start: s.start, end: s.end, hours, cost: Math.round(hours * (person?.rate ?? 0)) };
    });
}

export interface Exception {
  kind: "Void" | "Comp" | "Discount" | "Refund" | "Void order";
  at: number;
  orderNumber: number;
  what: string;
  amount: number;
  reason: string;
  by: string;
  approvedBy: string;
}

export interface DayReport {
  orders: number;
  guests: number;
  gross: number; // menu value of everything charged, before discounts
  discounts: number;
  comps: number;
  voids: number;
  service: number;
  tax: number;
  taxByRate: { rate: number; tax: number }[];
  taxAdded: number; // the part of `tax` charged on top, where menu prices do not include it
  rounding: number;
  net: number; // sales without tax, service or rounding
  total: number; // billed, before tips
  tips: number;
  refunds: number;
  overpaid: number; // handed over beyond the bill and the tip
  collected: number; // money in, tips included, refunds taken off
  byMethod: { method: PayMethod; count: number; amount: number; refunds: number }[];
  cash: { float: number; sales: number; refunds: number; ins: number; outs: number; expected: number };
  items: { name: string; qty: number; revenue: number }[];
  categories: { name: string; revenue: number }[];
  hours: { hour: number; total: number; orders: number }[];
  staff: { id: string; name: string; orders: number; sales: number; tips: number; service: number }[];
  exceptions: Exception[];
  open: Order[];
}

export function staffName(id: string | null, staff: Staff[]): string {
  return !id ? "" : id === BY_GUEST ? "Guests' phones" : (staff.find((s) => s.id === id)?.name ?? "Former staff");
}

export function dayReport(day: Day, all: Order[], staff: Staff[], categories: Category[]): DayReport {
  const name = (id: string | null) => staffName(id, staff);
  const orders = all.filter((o) => o.dayId === day.id);
  const paid = orders.filter((o) => o.status === "paid");

  const r: DayReport = {
    orders: paid.length,
    guests: 0,
    gross: 0,
    discounts: 0,
    comps: 0,
    voids: 0,
    service: 0,
    tax: 0,
    taxByRate: [],
    taxAdded: 0,
    rounding: 0,
    net: 0,
    total: 0,
    tips: 0,
    refunds: 0,
    overpaid: 0,
    collected: 0,
    byMethod: [],
    cash: { float: day.float, sales: 0, refunds: 0, ins: 0, outs: 0, expected: 0 },
    items: [],
    categories: [],
    hours: [],
    staff: [],
    exceptions: [],
    open: orders.filter((o) => o.status === "open" && o.lines.length > 0),
  };

  const taxRates = new Map<number, number>();
  const methods = new Map<PayMethod, { count: number; amount: number; refunds: number }>();
  const items = new Map<string, { qty: number; revenue: number }>();
  const cats = new Map<string, number>();
  const hours = new Map<number, { total: number; orders: number }>();
  const people = new Map<string, { orders: number; sales: number; tips: number; service: number }>();

  // Refunds count on the day the money went back, whichever day the order was from.
  for (const o of all) {
    for (const f of o.refunds) {
      if ((f.dayId ?? o.dayId) !== day.id) continue;
      r.refunds += f.amount;
      const m = methods.get(f.method) ?? { count: 0, amount: 0, refunds: 0 };
      m.refunds += f.amount;
      methods.set(f.method, m);
      if (f.method === "cash") r.cash.refunds += f.amount;
      const from = o.dayId === day.id ? "" : `, from ${new Date(o.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
      r.exceptions.push({ kind: "Refund", at: f.at, orderNumber: o.number, what: `Order #${o.number}${from}`, amount: f.amount, reason: f.reason, by: name(f.by), approvedBy: name(f.approvedBy) });
    }
  }

  for (const o of paid) {
    const t = computeTotals(o);
    r.guests += o.type === "dine-in" ? o.guests : 0;
    r.gross += t.subtotal;
    r.discounts += t.discount;
    r.service += t.service;
    r.tax += t.tax;
    if (!o.pricing.taxInclusive) r.taxAdded += t.tax;
    r.rounding += t.rounding;
    r.total += t.total;
    r.tips += t.tip;
    for (const row of t.taxRows) taxRates.set(row.rate, (taxRates.get(row.rate) ?? 0) + row.tax);

    for (const p of o.payments) {
      const m = methods.get(p.method) ?? { count: 0, amount: 0, refunds: 0 };
      m.count += 1;
      m.amount += p.amount + p.tip;
      methods.set(p.method, m);
      if (p.method === "cash") r.cash.sales += p.amount + p.tip;
    }

    for (const l of o.lines) {
      const value = l.qty * lineUnit(l);
      if (l.voided) continue;
      if (l.comp) {
        r.comps += value;
        r.exceptions.push({ kind: "Comp", at: l.comp.at, orderNumber: o.number, what: `${l.qty} ${l.name}`, amount: value, reason: l.comp.reason, by: name(l.comp.by), approvedBy: name(l.comp.approvedBy) });
      }
      const it = items.get(l.name) ?? { qty: 0, revenue: 0 };
      it.qty += l.qty;
      it.revenue += l.comp ? 0 : value;
      items.set(l.name, it);
      const cat = categories.find((c) => c.id === l.categoryId)?.name ?? "Other";
      cats.set(cat, (cats.get(cat) ?? 0) + (l.comp ? 0 : value));
    }

    if (o.discount && t.discount > 0) {
      r.exceptions.push({ kind: "Discount", at: o.closedAt ?? o.createdAt, orderNumber: o.number, what: o.discount.kind === "percent" ? `${o.discount.value}% off` : "Amount off", amount: t.discount, reason: o.discount.reason, by: name(o.discount.by), approvedBy: name(o.discount.approvedBy) });
    }

    const h = new Date(o.createdAt).getHours();
    const hr = hours.get(h) ?? { total: 0, orders: 0 };
    hr.total += t.total;
    hr.orders += 1;
    hours.set(h, hr);

    // By person, not by name: two people called Sam each have their own tips.
    const who = o.staffId;
    const ps = people.get(who) ?? { orders: 0, sales: 0, tips: 0, service: 0 };
    ps.orders += 1;
    ps.sales += t.total;
    ps.tips += t.tip;
    ps.service += t.service;
    people.set(who, ps);
  }

  // Voids count on any order of the day, paid or not.
  for (const o of orders) {
    for (const l of o.lines) {
      if (!l.voided) continue;
      const value = l.qty * lineUnit(l);
      r.voids += value;
      r.exceptions.push({ kind: "Void", at: l.voided.at, orderNumber: o.number, what: `${l.qty} ${l.name}`, amount: value, reason: l.voided.reason, by: name(l.voided.by), approvedBy: name(l.voided.approvedBy) });
    }
    if (o.status === "void" && o.voidInfo) {
      const value = o.lines.filter((l) => !l.voided).reduce((s, l) => s + l.qty * lineUnit(l), 0);
      r.voids += value;
      r.exceptions.push({ kind: "Void order", at: o.voidInfo.at, orderNumber: o.number, what: `Order #${o.number}`, amount: value, reason: o.voidInfo.reason, by: name(o.voidInfo.by), approvedBy: name(o.voidInfo.approvedBy) });
    }
  }

  for (const m of day.cashMoves) {
    if (m.kind === "in") r.cash.ins += m.amount;
    else r.cash.outs += m.amount;
  }
  r.cash.expected = r.cash.float + r.cash.sales - r.cash.refunds + r.cash.ins - r.cash.outs;

  // Same formula whether menu prices include tax or not, because `total` already reflects that.
  r.net = r.total - r.service - r.rounding - r.tax;
  // What was actually handed over, which is more than was billed when someone paid twice.
  const handed = [...methods.values()].reduce((s, m) => s + m.amount, 0);
  r.overpaid = handed - r.total - r.tips;
  r.collected = handed - r.refunds;
  r.taxByRate = [...taxRates.entries()].sort((a, b) => b[0] - a[0]).map(([rate, tax]) => ({ rate, tax }));
  r.byMethod = [...methods.entries()].map(([method, v]) => ({ method, ...v })).sort((a, b) => b.amount - a.amount);
  r.items = [...items.entries()].map(([n, v]) => ({ name: n, ...v })).sort((a, b) => b.revenue - a.revenue || b.qty - a.qty);
  r.categories = [...cats.entries()].map(([n, revenue]) => ({ name: n, revenue })).sort((a, b) => b.revenue - a.revenue);
  // In the order they were traded, so midnight comes after eleven at night and not before lunch.
  const first = new Date(day.openedAt).getHours();
  const since = (hour: number) => (hour - first + 24) % 24;
  r.hours = [...hours.entries()].map(([hour, v]) => ({ hour, ...v })).sort((a, b) => since(a.hour) - since(b.hour));
  r.staff = [...people.entries()].map(([id, v]) => ({ id, name: name(id), ...v })).sort((a, b) => b.sales - a.sales);
  r.exceptions.sort((a, b) => a.at - b.at);
  return r;
}
