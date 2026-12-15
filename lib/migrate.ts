import type { Category, PosData } from "./types";

export const DATA_VERSION = 3;

/** Brings data saved by an older version up to date without losing anything. */
export function migrate(d: Partial<PosData>, version: number): PosData {
  const data = { ...d } as PosData;
  if (version < 2) {
    const guessCourse = (c: Category) => {
      const n = c.name.toLowerCase();
      if (c.station !== "Kitchen") return 0;
      if (/start|small|soup|appet/.test(n)) return 1;
      if (/dessert|sweet|pudding/.test(n)) return 3;
      return 2;
    };
    data.settings = { ...data.settings, coursing: true };
    data.categories = (data.categories ?? []).map((c) => ({ ...c, course: (c as Category).course ?? guessCourse(c) }));
    data.items = (data.items ?? []).map((i) => ({ ...i, stock: i.stock ?? null }));
    data.staff = (data.staff ?? []).map((s) => ({ ...s, rate: s.rate ?? 0 }));
    data.orders = (data.orders ?? []).map((o) => ({
      ...o,
      guestId: o.guestId ?? null,
      bookingId: o.bookingId ?? null,
      readyBy: o.readyBy ?? null,
      firedCourse: o.firedCourse ?? 3,
      lines: o.lines.map((l) => ({ ...l, course: l.course ?? 0 })),
    }));
    data.tickets = (data.tickets ?? []).map((t) => ({ ...t, course: t.course ?? 0, readyBy: t.readyBy ?? null }));
    data.shifts = data.shifts ?? [];
    data.guests = data.guests ?? [];
    data.bookings = data.bookings ?? [];
  }
  if (version < 3) {
    data.settings = { ...data.settings, demo: true, guestTables: false, guestCollection: false, guestAuto: false, collectionMin: 20 };
    data.guestOrders = [];
    data.guestCalls = [];
    data.moved = {};
  }
  return data;
}
