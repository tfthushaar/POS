const exponentCache = new Map<string, number>();
const formatCache = new Map<string, Intl.NumberFormat>();

/** Number of decimal places the currency uses: 2 for GBP and INR, 0 for JPY. */
export function currencyExponent(currency: string): number {
  let exp = exponentCache.get(currency);
  if (exp === undefined) {
    try {
      exp = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
    } catch {
      exp = 2;
    }
    exponentCache.set(currency, exp);
  }
  return exp;
}

function formatter(currency: string, locale: string, symbol: boolean): Intl.NumberFormat {
  const key = `${currency}|${locale}|${symbol}`;
  let f = formatCache.get(key);
  if (!f) {
    const exp = currencyExponent(currency);
    try {
      f = symbol
        ? new Intl.NumberFormat(locale, { style: "currency", currency })
        : new Intl.NumberFormat(locale, { minimumFractionDigits: exp, maximumFractionDigits: exp });
    } catch {
      f = new Intl.NumberFormat("en-GB", { minimumFractionDigits: exp, maximumFractionDigits: exp });
    }
    formatCache.set(key, f);
  }
  return f;
}

export interface MoneyFmt {
  currency: string;
  locale: string;
}

/** Minor units to a display string, with the currency symbol. */
export function money(minor: number, fmt: MoneyFmt): string {
  const exp = currencyExponent(fmt.currency);
  return formatter(fmt.currency, fmt.locale, true).format(minor / 10 ** exp);
}

/** Minor units to a plain number string, no symbol. */
export function amount(minor: number, fmt: MoneyFmt): string {
  const exp = currencyExponent(fmt.currency);
  return formatter(fmt.currency, fmt.locale, false).format(minor / 10 ** exp);
}

/** User input like "8.50" or "8,50" to minor units. Returns null when it is not a number. */
export function toMinor(input: string | number, currency: string): number | null {
  const text = String(input).trim().replace(/[^\d.,-]/g, "");
  if (!text) return null;
  // Accept a comma as the decimal mark when it is the only separator and ends the number.
  const normalised = /^\d+,\d{1,2}$/.test(text) ? text.replace(",", ".") : text.replace(/,/g, "");
  const n = Number(normalised);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10 ** currencyExponent(currency));
}

/** Minor units to an editable major-unit string, e.g. 850 to "8.50". */
export function toMajorInput(minor: number, currency: string): string {
  const exp = currencyExponent(currency);
  return (minor / 10 ** exp).toFixed(exp);
}

/** The notes and coins a drawer holds, largest first, for counting it. Other currencies are counted as one number. */
export const CASH: Record<string, number[]> = {
  GBP: [50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01],
  EUR: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01],
  USD: [100, 50, 20, 10, 5, 1, 0.25, 0.1, 0.05, 0.01],
  INR: [500, 200, 100, 50, 20, 10, 5, 2, 1],
  AUD: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05],
  SGD: [100, 50, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05],
  AED: [500, 200, 100, 50, 20, 10, 5, 1, 0.5, 0.25],
  JPY: [10000, 5000, 1000, 500, 100, 50, 10, 5, 1],
};

/** A note or a coin as people write it: £20, £0.50. */
export function coin(major: number, fmt: MoneyFmt): string {
  const digits = major < 1 ? 2 : 0;
  return new Intl.NumberFormat(fmt.locale, { style: "currency", currency: fmt.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(major);
}

/** Converts minor units between currencies of different exponent while keeping the face value. */
export function rescale(minor: number, from: string, to: string): number {
  const diff = currencyExponent(to) - currencyExponent(from);
  return diff === 0 ? minor : Math.round(minor * 10 ** diff);
}
