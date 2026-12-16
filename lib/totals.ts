import type { LinePart, Order, OrderLine, OrderType, Pricing } from "./types";

export interface TaxRow {
  rate: number;
  base: number; // the amount the tax was worked out on
  tax: number;
}

export interface Totals {
  subtotal: number; // line totals; tax included when pricing is tax-inclusive
  discount: number;
  service: number;
  tax: number;
  taxRows: TaxRow[];
  rounding: number;
  total: number; // what the guest owes, before tips
  tip: number;
  paid: number; // applied to the bill, tips excluded
  refunded: number;
  balance: number; // total minus paid
}

/** Value of one line, ignoring discounts. Voided and comped lines are worth nothing. */
export function lineGross(line: OrderLine): number {
  if (line.voided || line.comp) return 0;
  return line.qty * lineUnit(line);
}

/** Price of one unit including its modifiers. */
export function lineUnit(line: OrderLine): number {
  return line.unitPrice + line.mods.reduce((s, m) => s + m.price, 0);
}

function rateFor(rates: [number, number], type: OrderType): number {
  return type === "dine-in" ? rates[0] : rates[1];
}

/**
 * Spreads `total` across `weights` in proportion, so the parts always add up exactly.
 * Largest-remainder method: no penny is lost or invented by rounding.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum === 0 || total === 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const parts = raw.map((r) => Math.floor(r));
  let left = total - parts.reduce((s, p) => s + p, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0 && k < order.length; k++, left--) parts[order[k].i] += 1;
  return parts;
}

function taxOn(base: number, rate: number, inclusive: boolean): number {
  if (rate <= 0 || base === 0) return 0;
  return inclusive ? Math.round(base - base / (1 + rate / 100)) : Math.round((base * rate) / 100);
}

export interface TotalsInput {
  type: OrderType;
  lines: OrderLine[];
  discount: Order["discount"];
  service: boolean;
  pricing: Pricing;
  payments?: Order["payments"];
  refunds?: Order["refunds"];
}

export function computeTotals(o: TotalsInput): Totals {
  const p = o.pricing;
  const grosses = o.lines.map(lineGross);
  const subtotal = grosses.reduce((s, g) => s + g, 0);

  let discount = 0;
  if (o.discount) {
    discount =
      o.discount.kind === "percent"
        ? Math.round((subtotal * o.discount.value) / 100)
        : o.discount.value;
    discount = Math.max(0, Math.min(discount, subtotal));
  }
  const shares = allocate(discount, grosses);
  const afterDiscount = subtotal - discount;

  const service =
    o.service && p.serviceRate > 0 ? Math.round((afterDiscount * p.serviceRate) / 100) : 0;

  // Tax is worked out per rate, because a bill can mix rates (eat-in food and drinks in Germany,
  // cold takeaway food in the UK, alcohol in Japan).
  const bases = new Map<number, number>();
  o.lines.forEach((line, i) => {
    const net = grosses[i] - shares[i];
    if (net === 0) return;
    const rate = rateFor(line.rates, o.type);
    bases.set(rate, (bases.get(rate) ?? 0) + net);
  });
  if (service > 0 && p.serviceTaxable) {
    const rate = rateFor(p.defaultRates, o.type);
    bases.set(rate, (bases.get(rate) ?? 0) + service);
  }
  const taxRows: TaxRow[] = [...bases.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([rate, base]) => ({ rate, base, tax: taxOn(base, rate, p.taxInclusive) }));
  const tax = taxRows.reduce((s, r) => s + r.tax, 0);

  const beforeRounding = afterDiscount + service + (p.taxInclusive ? 0 : tax);
  const unit = p.roundingUnit > 1 ? p.roundingUnit : 0;
  const rounded = unit ? Math.round(beforeRounding / unit) * unit : beforeRounding;
  const rounding = rounded - beforeRounding;

  const payments = o.payments ?? [];
  const paid = payments.reduce((s, x) => s + x.amount, 0);
  const tip = payments.reduce((s, x) => s + x.tip, 0);
  const refunded = (o.refunds ?? []).reduce((s, r) => s + r.amount, 0);

  return {
    subtotal,
    discount,
    service,
    tax,
    taxRows,
    rounding,
    total: rounded,
    tip,
    paid,
    refunded,
    balance: rounded - paid,
  };
}

/** Split a tax amount into printed parts, e.g. GST into CGST and SGST. */
export function splitTax(tax: number, split: Pricing["taxSplit"]): { label: string; amount: number }[] {
  if (!split || split.length === 0) return [];
  const parts = allocate(tax, split.map((s) => s.share));
  return split.map((s, i) => ({ label: s.label, amount: parts[i] }));
}

/**
 * The part of the bill that so many of each line come to, used when guests pay for their own items.
 * Discount, service, tax and rounding are shared out in proportion to the lines' value.
 */
export function shareOfLines(o: TotalsInput, picked: LinePart[]): number {
  const all = computeTotals(o);
  const subtotal = all.subtotal;
  if (subtotal === 0) return 0;
  const value = picked.reduce((sum, p) => {
    const l = o.lines.find((y) => y.id === p.lineId);
    return l ? sum + (lineGross(l) / l.qty) * Math.min(p.qty, l.qty) : sum;
  }, 0);
  return Math.round((all.total * value) / subtotal);
}
