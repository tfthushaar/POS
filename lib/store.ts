"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";
import { rescale } from "./money";
import { makeLine, modsFor, orderLabel, pricingFrom, sameLine, ticketsFor, uid } from "./orders";
import { regionByCode } from "./regions";
import { createSeed } from "./seed";
import { computeTotals } from "./totals";
import type {
  Allergen,
  Audit,
  Category,
  Customer,
  Discount,
  Item,
  ModifierGroup,
  Order,
  OrderType,
  Payment,
  PosData,
  RegionCode,
  Refund,
  Settings,
  Staff,
  Table,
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
  items: { name: string; price: number; allergens: Allergen[] }[];
}

type OrderPatch = Partial<{
  type: OrderType;
  tableId: string | null;
  guests: number;
  customer: Customer;
  allergy: string;
  note: string;
  service: boolean;
}>;

interface Actions {
  openDay(float: number, by: string): void;
  closeDay(counted: number, by: string): void;
  cashMove(kind: "in" | "out", amount: number, reason: string, by: string, approvedBy: string | null): void;

  createOrder(init: { type: OrderType; tableId: string | null; guests: number }, by: string): string | null;
  discardIfEmpty(orderId: string): void;
  addLines(orderId: string, lines: NewLine[]): void;
  setQty(orderId: string, lineId: string, qty: number): void;
  setLineNote(orderId: string, lineId: string, note: string): void;
  setLineMods(orderId: string, lineId: string, optionIds: string[]): void;
  voidLine(orderId: string, lineId: string, audit: Audit): void;
  compLine(orderId: string, lineId: string, audit: Audit | null): void;
  patchOrder(orderId: string, patch: OrderPatch): void;
  setDiscount(orderId: string, d: Discount | null): void;
  send(orderId: string): number;
  markBillPrinted(orderId: string): void;
  addPayment(orderId: string, p: Omit<Payment, "id" | "at">): void;
  voidOrder(orderId: string, audit: Audit): void;
  refund(orderId: string, r: Omit<Refund, "id" | "at">): void;

  toggleTicketItem(ticketId: string, lineId: string): void;
  setTicketStatus(ticketId: string, status: "new" | "ready" | "served"): void;

  saveCategory(c: Category): void;
  deleteCategory(id: string): void;
  saveItem(i: Item): void;
  deleteItem(id: string): void;
  toggleAvailable(id: string): void;
  saveGroup(g: ModifierGroup): void;
  deleteGroup(id: string): void;
  importMenu(cats: ImportedCategory[], replace: boolean): void;

  saveTable(t: Table): void;
  deleteTable(id: string): void;
  saveStaff(s: Staff): void;
  deleteStaff(id: string): void;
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

export const usePos = create<PosState>()(
  persist(
    immer((set, get) => ({
      ...createSeed(),

      openDay(float, by) {
        set((s) => {
          if (s.currentDayId) return;
          const id = uid();
          s.days.push({
            id,
            number: s.days.length + 1,
            openedAt: now(),
            openedBy: by,
            float,
            cashMoves: [],
            orderSeq: 0,
            closedAt: null,
            closedBy: null,
            counted: null,
          });
          s.currentDayId = id;
        });
      },

      closeDay(counted, by) {
        set((s) => {
          const day = s.days.find((d) => d.id === s.currentDayId);
          if (!day) return;
          // Empty orders left open are noise, not sales.
          s.orders = s.orders.filter((o) => !(o.status === "open" && o.lines.length === 0));
          day.closedAt = now();
          day.closedBy = by;
          day.counted = counted;
          s.currentDayId = null;
          s.tickets = s.tickets.filter((t) => t.status !== "served");
        });
      },

      cashMove(kind, amount, reason, by, approvedBy) {
        set((s) => {
          const day = s.days.find((d) => d.id === s.currentDayId);
          if (!day) return;
          day.cashMoves.push({ id: uid(), kind, amount, reason, by, approvedBy, at: now() });
        });
      },

      createOrder(init, by) {
        const day = get().days.find((d) => d.id === get().currentDayId);
        if (!day) return null;
        const id = uid();
        set((s) => {
          const d = s.days.find((x) => x.id === s.currentDayId)!;
          d.orderSeq += 1;
          s.orders.push({
            id,
            number: d.orderSeq,
            dayId: d.id,
            type: init.type,
            tableId: init.type === "dine-in" ? init.tableId : null,
            guests: init.guests,
            customer: { name: "", phone: "", address: "" },
            allergy: "",
            note: "",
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
          });
        });
        return id;
      },

      discardIfEmpty(orderId) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (o && o.status === "open" && o.lines.length === 0 && o.payments.length === 0) {
            s.orders = s.orders.filter((x) => x.id !== orderId);
          }
        });
      },

      addLines(orderId, lines) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          for (const nl of lines) {
            const item = s.items.find((i) => i.id === nl.itemId);
            if (!item || !item.available) continue;
            const category = s.categories.find((c) => c.id === item.categoryId);
            const mods = modsFor(item, s.modifierGroups, nl.optionIds);
            const note = nl.note.trim();
            const existing = o.lines.find((l) => sameLine(l, item.id, mods, note));
            if (existing) existing.qty += Math.max(1, nl.qty);
            else o.lines.push(makeLine({ item, category, settings: s.settings, mods, note, qty: nl.qty }));
          }
          o.billPrintedAt = null;
        });
      },

      setQty(orderId, lineId, qty) {
        set((s) => {
          const o = findOrder(s, orderId);
          if (!editable(o)) return;
          const l = o.lines.find((x) => x.id === lineId);
          if (!l || l.sentAt) return; // sent lines are voided, not edited
          if (qty <= 0) o.lines = o.lines.filter((x) => x.id !== lineId);
          else l.qty = qty;
          o.billPrintedAt = null;
        });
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

      voidLine(orderId, lineId, audit) {
        set((s) => {
          const o = findOrder(s, orderId);
          const l = o?.lines.find((x) => x.id === lineId);
          if (!editable(o) || !l || !l.sentAt) return;
          l.voided = audit;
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
          const typeChanged = patch.type && patch.type !== o.type;
          Object.assign(o, patch);
          if (o.type !== "dine-in") o.tableId = null;
          if (typeChanged) {
            o.service = o.type === "dine-in" && s.settings.serviceDefaultOn && o.pricing.serviceRate > 0;
          }
          const label = orderLabel(o, s.tables);
          for (const t of s.tickets) {
            if (t.orderId !== orderId) continue;
            t.label = label;
            t.allergy = o.allergy;
            t.note = o.note;
          }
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
        const o = get().orders.find((x) => x.id === orderId);
        if (!o || o.status !== "open") return 0;
        const ids = o.lines.filter((l) => !l.sentAt && !l.voided).map((l) => l.id);
        if (ids.length === 0) return 0;
        set((s) => {
          const order = findOrder(s, orderId)!;
          const at = now();
          const made = ticketsFor(order, ids, orderLabel(order, s.tables), at);
          const round = made[0]?.round ?? 1;
          for (const l of order.lines) {
            if (ids.includes(l.id)) {
              l.sentAt = at;
              l.round = round;
            }
          }
          s.tickets.push(...made);
        });
        return ids.length;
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
        set((s) => {
          const o = findOrder(s, orderId);
          if (!o || o.status !== "paid") return;
          const t = computeTotals(o);
          const room = t.paid + t.tip - t.refunded;
          const amount = Math.max(0, Math.min(r.amount, room));
          if (amount > 0) o.refunds.push({ ...r, amount, id: uid(), at: now() });
        });
      },

      toggleTicketItem(ticketId, lineId) {
        set((s) => {
          const t = s.tickets.find((x) => x.id === ticketId);
          const it = t?.items.find((x) => x.lineId === lineId);
          if (it) it.done = !it.done;
        });
      },

      setTicketStatus(ticketId, status) {
        set((s) => {
          const t = s.tickets.find((x) => x.id === ticketId);
          if (!t) return;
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
          if (i) i.available = !i.available;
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
                taxRate: null,
                takeawayTaxRate: null,
              };
              s.categories.push(cat);
            }
            for (const it of c.items) {
              const exists = s.items.find(
                (x) => x.categoryId === cat!.id && x.name.toLowerCase() === it.name.trim().toLowerCase(),
              );
              if (exists) {
                exists.price = it.price;
                exists.allergens = it.allergens;
              } else {
                s.items.push({
                  id: uid(),
                  name: it.name.trim(),
                  price: it.price,
                  categoryId: cat.id,
                  available: true,
                  allergens: it.allergens,
                  modifierGroupIds: [],
                });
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
        });
      },

      deleteTable(id) {
        set((s) => {
          if (s.orders.some((o) => o.status === "open" && o.tableId === id)) return;
          s.tables = s.tables.filter((t) => t.id !== id);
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
        });
      },

      updateSettings(patch) {
        set((s) => {
          const from = s.settings.currency;
          Object.assign(s.settings, patch);
          if (patch.currency) rescaleMoney(s, from, patch.currency);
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
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // zustand does not write the starting state. The demo seed has random ids that the session
      // and other tabs point at, so it must be saved before anything refers to it.
      onRehydrateStorage: () => () => {
        if (typeof localStorage === "undefined" || localStorage.getItem("pos-data")) return;
        queueMicrotask(() => usePos.setState({}));
      },
      partialize: (s) => ({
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
      }),
    },
  ),
);

/** The open day, if there is one. */
export function useCurrentDay() {
  return usePos((s) => s.days.find((d) => d.id === s.currentDayId) ?? null);
}
