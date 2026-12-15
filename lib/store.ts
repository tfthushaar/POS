"use client";

import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";
import { rescale } from "./money";
import { clashes, courseToFire, makeLine, missingChoices, modsFor, orderLabel, pricingFrom, sameLine, samePhone, seated, soldOut, ticketsFor, uid } from "./orders";
import { regionByCode } from "./regions";
import { createSeed } from "./seed";
import { computeTotals } from "./totals";
import type {
  Allergen,
  Audit,
  Booking,
  Category,
  Customer,
  Discount,
  Guest,
  Item,
  ModifierGroup,
  Order,
  OrderLine,
  OrderType,
  Payment,
  PosData,
  RegionCode,
  Refund,
  Settings,
  Staff,
  Table,
  Ticket,
} from "./types";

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

interface Actions {
  openDay(float: number, by: string): void;
  closeDay(counted: number, by: string): void;
  cashMove(kind: "in" | "out", amount: number, reason: string, by: string, approvedBy: string | null): void;

  createOrder(init: { type: OrderType; tableId: string | null; guests: number }, by: string): string | null;
  /** Removes an order left with nothing on it, unless guests are seated at a table. */
  discardIfEmpty(orderId: string): void;
  /** Guests left before ordering: removes the empty order so the table is free. */
  freeTable(orderId: string): boolean;
  /** Adds lines; returns the names of items that ran out of stock part way. */
  addLines(orderId: string, lines: NewLine[]): string[];
  /** Returns false when stock ran out before reaching `qty`. */
  setQty(orderId: string, lineId: string, qty: number): boolean;
  setLineNote(orderId: string, lineId: string, note: string): void;
  setLineMods(orderId: string, lineId: string, optionIds: string[]): void;
  restoreLine(orderId: string, line: OrderLine, index: number): void;
  /** Undo for clearing or freeing: puts the order back. False when its table has been taken since. */
  restoreOrder(order: Order): boolean;
  voidLine(orderId: string, lineId: string, audit: Audit): void;
  compLine(orderId: string, lineId: string, audit: Audit | null): void;
  patchOrder(orderId: string, patch: OrderPatch): void;
  setDiscount(orderId: string, d: Discount | null): void;
  send(orderId: string): number;
  fireNext(orderId: string): number | null;
  moveLines(fromId: string, lineIds: string[], toId: string): boolean;
  mergeInto(fromId: string, toId: string): boolean;
  markBillPrinted(orderId: string): void;
  addPayment(orderId: string, p: Omit<Payment, "id" | "at">): void;
  voidOrder(orderId: string, audit: Audit): void;
  /** Money back on a paid order. Needs an open day, because the refund belongs to the day it is given. */
  refund(orderId: string, r: Omit<Refund, "id" | "at" | "dayId">): boolean;

  toggleTicketItem(ticketId: string, lineId: string): void;
  setTicketStatus(ticketId: string, status: "new" | "ready" | "served"): void;

  saveCategory(c: Category): void;
  deleteCategory(id: string): void;
  saveItem(i: Item): void;
  deleteItem(id: string): void;
  toggleAvailable(id: string): void;
  setStock(id: string, stock: number | null): void;
  saveGroup(g: ModifierGroup): void;
  deleteGroup(id: string): void;
  importMenu(cats: ImportedCategory[], replace: boolean): void;

  saveTable(t: Table): void;
  deleteTable(id: string): void;
  saveStaff(s: Staff): void;
  deleteStaff(id: string): void;
  /** Clocks someone in or out; returns what happened. */
  clock(staffId: string): "in" | "out";

  saveGuest(g: Guest): void;
  deleteGuest(id: string): void;
  saveBooking(b: Booking): void;
  setBookingStatus(id: string, status: Booking["status"]): void;
  /** Seats a booking or waitlist party at a table; returns the new order id. */
  seatBooking(id: string, tableId: string, by: string): string | null;

  updateSettings(patch: Partial<Settings>): void;
  applyRegion(code: RegionCode): void;
  resetDemo(): void;
}

export type PosState = PosData & Actions;

const now = () => Date.now();

function findOrder(s: PosData, id: string): Order | undefined {
  return s.orders.find((o) => o.id === id);
}

function editable(o: Order | undefined): o is Order {
  return !!o && o.status === "open";
}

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

/** Open orders with nothing paid yet follow the current settings; anything with a payment keeps its own. */
function refreshOpenPricing(s: PosData) {
  const pricing = pricingFrom(s.settings);
  for (const o of s.orders) {
    if (o.status === "open" && o.payments.length === 0) o.pricing = { ...pricing };
  }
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
function attachGuest(s: PosData, o: Order) {
  const phone = o.customer.phone.trim();
  if (!phone) {
    o.guestId = null;
    return;
  }
  let g = s.guests.find((x) => samePhone(x.phone, phone));
  if (!g) {
    g = { id: uid(), name: o.customer.name.trim(), phone, allergy: o.allergy.trim(), note: "", createdAt: now() };
    s.guests.push(g);
  } else {
    if (!g.name && o.customer.name.trim()) g.name = o.customer.name.trim();
    if (o.allergy.trim() && !g.allergy) g.allergy = o.allergy.trim();
  }
  o.guestId = g.id;
}

function blankOrder(s: PosData, init: { type: OrderType; tableId: string | null; guests: number }, by: string): Order | null {
  const d = s.days.find((x) => x.id === s.currentDayId);
  if (!d) return null;
  d.orderSeq += 1;
  return {
    id: uid(),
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
    createdAt: now(),
    closedAt: null,
    staffId: by,
    billPrintedAt: null,
  };
}

/** Moves lines between two open orders, taking their kitchen tickets along. */
function moveLinesIn(s: PosData, from: Order, to: Order, lineIds: string[]) {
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
      t.items = t.items.filter((i) => !lineIds.includes(i.lineId));
      s.tickets.push({ ...structuredClone(t), id: uid(), orderId: to.id, items: mine });
    }
  }
  from.billPrintedAt = null;
  to.billPrintedAt = null;
  syncTickets(s, to);
}

function isEmpty(o: Order): boolean {
  return o.status === "open" && o.lines.length === 0 && o.payments.length === 0;
}

function removeOrder(s: PosData, id: string) {
  s.orders = s.orders.filter((o) => o.id !== id);
  s.tickets = s.tickets.filter((t) => t.orderId !== id);
  for (const b of s.bookings) if (b.orderId === id) b.orderId = null;
}

export const usePos = create<PosState>()(
  persist(
    immer((set, get) => ({
      ...createSeed(),

      openDay(float, by) {
        set((s) => {
          if (s.currentDayId) return;
          const id = uid();
          s.days.push({ id, number: s.days.length + 1, openedAt: now(), openedBy: by, float, cashMoves: [], orderSeq: 0, closedAt: null, closedBy: null, counted: null });
          s.currentDayId = id;
        });
      },

      closeDay(counted, by) {
        set((s) => {
          const day = s.days.find((d) => d.id === s.currentDayId);
          if (!day) return;
          for (const o of s.orders.filter((x) => x.status === "open" && x.lines.length === 0)) removeOrder(s, o.id);
          day.closedAt = now();
          day.closedBy = by;
          day.counted = counted;
          s.currentDayId = null;
          s.tickets = s.tickets.filter((t) => t.status === "new" || t.status === "ready");
        });
      },

      cashMove(kind, amount, reason, by, approvedBy) {
        set((s) => {
          const day = s.days.find((d) => d.id === s.currentDayId);
          if (day) day.cashMoves.push({ id: uid(), kind, amount, reason, by, approvedBy, at: now() });
        });
      },

      createOrder(init, by) {
        let id: string | null = null;
        set((s) => {
          const o = blankOrder(s, init, by);
          if (!o) return;
          s.orders.push(o);
          id = o.id;
        });
        return id;
      },

      discardIfEmpty(orderId) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (o && isEmpty(o) && !seated(o)) removeOrder(s, orderId);
        });
      },

      freeTable(orderId) {
        let ok = false;
        set((s) => {
          const o = findOrder(s, orderId);
          if (!o || !isEmpty(o)) return;
          removeOrder(s, orderId);
          ok = true;
        });
        return ok;
      },

      addLines(orderId, lines) {
        const short: string[] = [];
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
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
            const category = s.categories.find((c) => c.id === item.categoryId);
            const mods = modsFor(item, s.modifierGroups, nl.optionIds);
            const note = nl.note.trim();
            const existing = o.lines.find((l) => sameLine(l, item.id, mods, note));
            if (existing) existing.qty += got;
            else o.lines.push(makeLine({ item, category, settings: s.settings, mods, note, qty: got }));
          }
          o.billPrintedAt = null;
        });
        return short;
      },

      setQty(orderId, lineId, qty) {
        let ok = true;
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          const l = o.lines.find((x) => x.id === lineId);
          if (!l || l.sentAt) return; // sent lines are voided, not edited
          const target = Math.max(0, Math.round(qty));
          if (target > l.qty) {
            const got = takeStock(s, l.itemId, target - l.qty);
            ok = got === target - l.qty;
            l.qty += got;
          } else {
            returnStock(s, l.itemId, l.qty - target);
            l.qty = target;
          }
          if (l.qty === 0) o.lines = o.lines.filter((x) => x.id !== lineId);
          o.billPrintedAt = null;
        });
        return ok;
      },

      setLineNote(orderId, lineId, note) {
        set((s) => {
          const o = findOrder(s, orderId);
          const l = o?.lines.find((x) => x.id === lineId);
          if (editable(o) && l && !l.sentAt) l.note = note;
        });
      },

      setLineMods(orderId, lineId, optionIds) {
        set((s) => {
          const o = findOrder(s, orderId);
          const l = o?.lines.find((x) => x.id === lineId);
          if (!editable(o) || !l || l.sentAt) return;
          const item = s.items.find((i) => i.id === l.itemId);
          if (item) l.mods = modsFor(item, s.modifierGroups, optionIds);
        });
      },

      restoreLine(orderId, line, index) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o) || o.lines.some((l) => l.id === line.id)) return;
          const got = takeStock(s, line.itemId, line.qty);
          if (got === 0) return;
          o.lines.splice(Math.min(index, o.lines.length), 0, { ...line, qty: got });
        });
      },

      restoreOrder(order) {
        let ok = false;
        set((s) => {
          // Clearing a seated table leaves its empty order in place; anything more has moved on since.
          const at = s.orders.findIndex((o) => o.id === order.id);
          if (at >= 0 && !isEmpty(s.orders[at])) return;
          if (order.tableId && s.orders.some((o) => o.id !== order.id && o.status === "open" && o.tableId === order.tableId)) return;
          const copy = structuredClone(order);
          copy.lines = copy.lines.filter((l) => {
            l.qty = takeStock(s, l.itemId, l.qty);
            return l.qty > 0;
          });
          if (at >= 0) s.orders[at] = copy;
          else s.orders.push(copy);
          ok = true;
        });
        return ok;
      },

      voidLine(orderId, lineId, audit) {
        set((s) => {
          const o = findOrder(s, orderId);
          const l = o?.lines.find((x) => x.id === lineId);
          if (!editable(o) || !l || !l.sentAt || l.voided) return;
          l.voided = audit;
          returnStock(s, l.itemId, l.qty);
          o.billPrintedAt = null;
          for (const t of s.tickets) {
            if (t.orderId !== orderId) continue;
            for (const ti of t.items) if (ti.lineId === lineId) ti.voided = true;
          }
        });
      },

      compLine(orderId, lineId, audit) {
        set((s) => {
          const o = findOrder(s, orderId);
          const l = o?.lines.find((x) => x.id === lineId);
          if (!editable(o) || !l || l.voided) return;
          l.comp = audit;
          o.billPrintedAt = null;
        });
      },

      patchOrder(orderId, patch) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          const typeChanged = patch.type !== undefined && patch.type !== o.type;
          Object.assign(o, patch);
          if (o.type !== "dine-in") o.tableId = null;
          if (o.type === "dine-in") o.readyBy = null;
          if (typeChanged) o.service = o.type === "dine-in" && s.settings.serviceDefaultOn && o.pricing.serviceRate > 0;
          if (patch.customer !== undefined || patch.allergy !== undefined) attachGuest(s, o);
          syncTickets(s, o);
          o.billPrintedAt = null;
        });
      },

      setDiscount(orderId, d) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          o.discount = d;
          o.billPrintedAt = null;
        });
      },

      send(orderId) {
        let count = 0;
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          const sending = o.lines.filter((l) => !l.sentAt && !l.voided);
          if (!sending.length) return;
          // Nothing goes to the kitchen while a dish still needs a required choice.
          if (sending.some((l) => missingChoices(l.itemId, l.mods.map((m) => m.id), s.items, s.modifierGroups).length)) return;
          const at = now();
          const fired = courseToFire(o, sending, s.tickets, s.settings.coursing);
          o.firedCourse = fired;
          const made = ticketsFor(o, sending.map((l) => l.id), orderLabel(o, s.tables), at, fired, s.settings.coursing);
          const round = made[0]?.round ?? 1;
          for (const l of sending) {
            l.sentAt = at;
            l.round = round;
          }
          s.tickets.push(...made);
          count = sending.reduce((n, l) => n + l.qty, 0);
        });
        return count;
      },

      fireNext(orderId) {
        let fired: number | null = null;
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          const held = s.tickets.filter((t) => t.orderId === orderId && t.status === "held");
          if (!held.length) return;
          const next = Math.min(...held.map((t) => t.course));
          o.firedCourse = Math.max(o.firedCourse, next);
          const at = now();
          for (const t of held) {
            if (t.course <= o.firedCourse) {
              t.status = "new";
              t.createdAt = at;
            }
          }
          fired = next;
        });
        return fired;
      },

      moveLines(fromId, lineIds, toId) {
        let ok = false;
        set((s) => {
          const from = findOrder(s, fromId);
          const to = findOrder(s, toId);
          if (!editable(from) || !editable(to) || from.id === to.id || from.payments.length) return;
          moveLinesIn(s, from, to, lineIds);
          if (from.lines.length === 0) removeOrder(s, from.id);
          ok = true;
        });
        return ok;
      },

      mergeInto(fromId, toId) {
        let ok = false;
        set((s) => {
          const from = findOrder(s, fromId);
          const to = findOrder(s, toId);
          if (!editable(from) || !editable(to) || from.id === to.id || from.payments.length) return;
          moveLinesIn(s, from, to, from.lines.map((l) => l.id));
          to.guests += from.guests;
          if (from.allergy && !to.allergy.toLowerCase().includes(from.allergy.toLowerCase())) {
            to.allergy = to.allergy ? `${to.allergy}; ${from.allergy}` : from.allergy;
          }
          if (from.note) to.note = to.note ? `${to.note}; ${from.note}` : from.note;
          syncTickets(s, to);
          removeOrder(s, from.id);
          ok = true;
        });
        return ok;
      },

      markBillPrinted(orderId) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (editable(o)) o.billPrintedAt = now();
        });
      },

      addPayment(orderId, p) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          o.payments.push({ ...p, id: uid(), at: now() });
          if (computeTotals(o).balance <= 0) {
            o.status = "paid";
            o.closedAt = now();
          }
        });
      },

      voidOrder(orderId, audit) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o) || o.payments.length > 0) return;
          for (const l of o.lines) if (!l.voided) returnStock(s, l.itemId, l.qty);
          o.status = "void";
          o.voidInfo = audit;
          o.closedAt = now();
          for (const t of s.tickets) {
            if (t.orderId !== orderId) continue;
            for (const ti of t.items) ti.voided = true;
          }
        });
      },

      refund(orderId, r) {
        let ok = false;
        set((s) => {
          const o = findOrder(s, orderId);
          if (!o || o.status !== "paid" || !s.currentDayId) return;
          const t = computeTotals(o);
          const room = t.paid + t.tip - t.refunded;
          const amount = Math.max(0, Math.min(r.amount, room));
          if (amount <= 0) return;
          o.refunds.push({ ...r, amount, id: uid(), at: now(), dayId: s.currentDayId });
          ok = true;
        });
        return ok;
      },

      toggleTicketItem(ticketId, lineId) {
        set((s) => {
          const t = s.tickets.find((x) => x.id === ticketId);
          const it = t?.items.find((x) => x.lineId === lineId);
          if (t && t.status === "new" && it && !it.voided) it.done = !it.done;
        });
      },

      setTicketStatus(ticketId, status) {
        set((s) => {
          const t = s.tickets.find((x) => x.id === ticketId);
          if (!t || t.status === "held") return;
          t.status = status;
          if (status === "ready") {
            t.readyAt = now();
            t.items.forEach((i) => (i.done = true));
          }
          if (status === "new") t.readyAt = null;
        });
      },

      saveCategory(c) {
        set((s) => {
          const i = s.categories.findIndex((x) => x.id === c.id);
          if (i >= 0) s.categories[i] = c;
          else s.categories.push(c);
        });
      },

      deleteCategory(id) {
        set((s) => {
          s.categories = s.categories.filter((c) => c.id !== id);
          s.items = s.items.filter((i) => i.categoryId !== id);
        });
      },

      saveItem(item) {
        set((s) => {
          const i = s.items.findIndex((x) => x.id === item.id);
          if (i >= 0) s.items[i] = item;
          else s.items.push(item);
        });
      },

      deleteItem(id) {
        set((s) => {
          s.items = s.items.filter((i) => i.id !== id);
        });
      },

      toggleAvailable(id) {
        set((s) => {
          const i = s.items.find((x) => x.id === id);
          if (!i) return;
          if (soldOut(i)) {
            // Back on sale. If it had been counted down to nothing, it is no longer counted.
            i.available = true;
            if (i.stock === 0) i.stock = null;
          } else {
            i.available = false;
          }
        });
      },

      setStock(id, stock) {
        set((s) => {
          const i = s.items.find((x) => x.id === id);
          if (i) i.stock = stock == null ? null : Math.max(0, Math.round(stock));
        });
      },

      saveGroup(g) {
        set((s) => {
          const i = s.modifierGroups.findIndex((x) => x.id === g.id);
          if (i >= 0) s.modifierGroups[i] = g;
          else s.modifierGroups.push(g);
        });
      },

      deleteGroup(id) {
        set((s) => {
          s.modifierGroups = s.modifierGroups.filter((g) => g.id !== id);
          for (const i of s.items) i.modifierGroupIds = i.modifierGroupIds.filter((g) => g !== id);
        });
      },

      importMenu(cats, replace) {
        set((s) => {
          if (replace) {
            s.categories = [];
            s.items = [];
          }
          for (const c of cats) {
            const name = c.name.trim() || "Menu";
            let cat = s.categories.find((x) => x.name.toLowerCase() === name.toLowerCase());
            if (!cat) {
              cat = {
                id: uid(),
                name,
                station: s.settings.stations.includes(c.station) ? c.station : s.settings.stations[0],
                course: Math.max(0, Math.min(3, Math.round(c.course))),
                taxRate: null,
                takeawayTaxRate: null,
              };
              s.categories.push(cat);
            }
            for (const it of c.items) {
              const itemName = it.name.trim();
              if (!itemName) continue;
              const exists = s.items.find((x) => x.categoryId === cat!.id && x.name.toLowerCase() === itemName.toLowerCase());
              if (exists) {
                exists.price = it.price;
                // An import never takes allergen information away; it can only add to it.
                exists.allergens = [...new Set([...exists.allergens, ...it.allergens])];
              } else {
                s.items.push({ id: uid(), name: itemName, price: it.price, categoryId: cat.id, available: true, stock: null, allergens: it.allergens, modifierGroupIds: [] });
              }
            }
          }
        });
      },

      saveTable(t) {
        set((s) => {
          const i = s.tables.findIndex((x) => x.id === t.id);
          if (i >= 0) s.tables[i] = t;
          else s.tables.push(t);
          for (const o of s.orders) if (o.status === "open" && o.tableId === t.id) syncTickets(s, o);
        });
      },

      deleteTable(id) {
        set((s) => {
          if (s.orders.some((o) => o.status === "open" && o.tableId === id)) return;
          s.tables = s.tables.filter((t) => t.id !== id);
          for (const b of s.bookings) if (b.tableId === id) b.tableId = null;
        });
      },

      saveStaff(st) {
        set((s) => {
          const i = s.staff.findIndex((x) => x.id === st.id);
          if (i >= 0) s.staff[i] = st;
          else s.staff.push(st);
        });
      },

      deleteStaff(id) {
        set((s) => {
          const managers = s.staff.filter((x) => x.role === "manager");
          if (managers.length === 1 && managers[0].id === id) return; // never lock everyone out
          s.staff = s.staff.filter((x) => x.id !== id);
          for (const sh of s.shifts) if (sh.staffId === id && sh.end == null) sh.end = now();
        });
      },

      clock(staffId) {
        let result: "in" | "out" = "in";
        set((s) => {
          const open = s.shifts.find((x) => x.staffId === staffId && x.end == null);
          if (open) {
            open.end = now();
            result = "out";
          } else {
            s.shifts.push({ id: uid(), staffId, start: now(), end: null });
            result = "in";
          }
        });
        return result;
      },

      saveGuest(g) {
        set((s) => {
          const i = s.guests.findIndex((x) => x.id === g.id);
          if (i >= 0) s.guests[i] = g;
          else s.guests.push(g);
        });
      },

      deleteGuest(id) {
        set((s) => {
          s.guests = s.guests.filter((g) => g.id !== id);
          for (const o of s.orders) if (o.guestId === id) o.guestId = null;
        });
      },

      saveBooking(b) {
        set((s) => {
          const i = s.bookings.findIndex((x) => x.id === b.id);
          if (i >= 0) s.bookings[i] = b;
          else s.bookings.push(b);
          if (b.phone.trim() && !s.guests.some((g) => samePhone(g.phone, b.phone))) {
            s.guests.push({ id: uid(), name: b.name.trim(), phone: b.phone.trim(), allergy: "", note: "", createdAt: now() });
          }
        });
      },

      setBookingStatus(id, status) {
        set((s) => {
          const b = s.bookings.find((x) => x.id === id);
          if (b) b.status = status;
        });
      },

      seatBooking(id, tableId, by) {
        let orderId: string | null = null;
        set((s) => {
          const b = s.bookings.find((x) => x.id === id);
          if (!b || (b.status !== "booked" && b.status !== "waiting")) return;
          if (s.orders.some((o) => o.status === "open" && o.tableId === tableId)) return;
          const o = blankOrder(s, { type: "dine-in", tableId, guests: b.size }, by);
          if (!o) return;
          o.customer = { name: b.name, phone: b.phone, address: "" };
          o.bookingId = b.id;
          o.note = b.note;
          const guest = b.phone.trim() ? s.guests.find((g) => samePhone(g.phone, b.phone)) : undefined;
          if (guest?.allergy) o.allergy = guest.allergy;
          attachGuest(s, o);
          s.orders.push(o);
          b.status = "seated";
          b.tableId = tableId;
          b.orderId = o.id;
          orderId = o.id;
        });
        return orderId;
      },

      updateSettings(patch) {
        set((s) => {
          const from = s.settings.currency;
          Object.assign(s.settings, patch);
          if (patch.currency) rescaleMoney(s, from, patch.currency);
          // A category sending to a station that no longer exists sends to the first one.
          if (patch.stations) for (const c of s.categories) if (!s.settings.stations.includes(c.station)) c.station = s.settings.stations[0];
          refreshOpenPricing(s);
        });
      },

      applyRegion(code) {
        set((s) => {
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
          for (const c of s.categories) {
            const over = r.stationRates?.[c.station];
            c.taxRate = over ? over[0] : null;
            c.takeawayTaxRate = over ? over[1] : null;
          }
          refreshOpenPricing(s);
        });
      },

      resetDemo() {
        set(() => createSeed());
      },
    })),
    {
      name: "pos-data",
      version: 2,
      storage: createJSONStorage(() => localStorage),
      partialize: (s): PosData => ({
        settings: s.settings,
        categories: s.categories,
        items: s.items,
        modifierGroups: s.modifierGroups,
        tables: s.tables,
        staff: s.staff,
        orders: s.orders,
        tickets: s.tickets,
        days: s.days,
        currentDayId: s.currentDayId,
        shifts: s.shifts,
        guests: s.guests,
        bookings: s.bookings,
      }),
      migrate: (persisted, version) => migrate(persisted as Partial<PosData>, version),
      // zustand does not write the starting state. The demo seed has random ids that the session
      // and other tabs point at, so it must be saved before anything refers to it.
      onRehydrateStorage: () => () => {
        if (typeof localStorage === "undefined" || localStorage.getItem("pos-data")) return;
        queueMicrotask(() => usePos.setState({}));
      },
    },
  ),
);

/** Brings data saved by an older version up to date without losing anything. */
function migrate(d: Partial<PosData>, version: number): PosData {
  const data = d as PosData;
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
  return data;
}

/** For each line on a kitchen ticket: the allergens it contains that the order's allergy names. */
export function useTicketClashes(t: Ticket): Map<string, string[]> {
  const orders = usePos((s) => s.orders);
  const items = usePos((s) => s.items);
  return useMemo(() => {
    const found = new Map<string, string[]>();
    if (!t.allergy) return found;
    const o = orders.find((x) => x.id === t.orderId);
    for (const ti of t.items) {
      const line = o?.lines.find((l) => l.id === ti.lineId);
      const item = line && items.find((i) => i.id === line.itemId);
      const hit = item ? clashes(item.allergens, t.allergy) : [];
      if (hit.length) found.set(ti.lineId, hit);
    }
    return found;
  }, [t, orders, items]);
}

/** The open day, if there is one. */
export function useCurrentDay() {
  return usePos((s) => s.days.find((d) => d.id === s.currentDayId) ?? null);
}
