"use client";

import { useMemo } from "react";
import { create } from "zustand";
import { dispatch, getData, replaceAll, useLink, watchData } from "./engine";
import { clashes, soldOut } from "./orders";
import { rules, whereIs, type RuleArgs, type RuleName, type RuleResult } from "./rules";
import { createSeed } from "./seed";
import type { Booking, Category, Guest, Item, ModifierGroup, PosData, Staff, Table, Ticket } from "./types";

// What the screens use: the restaurant's data, and one function for everything that can be done to it.
// What each action does is written in rules.ts; where it is kept and who else hears of it, in engine.ts.

export type { ImportedCategory, NewLine, OrderPatch } from "./rules";

type Basic = { [K in RuleName]: (...args: RuleArgs<K>) => RuleResult<K> };

/** Saves a record. `was` is how it looked when editing began, so only what was really changed is written. */
type Save<T> = (value: T, was?: T) => void;

interface Actions extends Omit<Basic, "openDay" | "send" | "saveCategory" | "saveItem" | "saveGroup" | "saveTable" | "saveStaff" | "saveGuest" | "saveBooking"> {
  openDay(float: number, by: string): void;
  /** Sends everything on the order that has not gone yet. Returns how many portions went. */
  send(orderId: string): number;
  /** Tells the kitchen to start the next course that is waiting. */
  fireNext(orderId: string): void;
  toggleAvailable(id: string): void;
  /** Clocks someone in or out; returns what happened. */
  clock(staffId: string): "in" | "out";
  saveCategory: Save<Category>;
  saveItem: Save<Item>;
  saveGroup: Save<ModifierGroup>;
  saveTable: Save<Table>;
  saveStaff: Save<Staff>;
  saveGuest: Save<Guest>;
  saveBooking: Save<Booking>;
  resetDemo(): void;
}

export type PosState = PosData & Actions;

const basic = Object.fromEntries((Object.keys(rules) as RuleName[]).map((k) => [k, (...args: unknown[]) => dispatch(k, args as never)])) as unknown as Basic;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function saver<T extends { id: string }>(list: (d: PosData) => T[], write: (value: T, keys: string[] | null) => void): Save<T> {
  return (value, was) => {
    const here = list(getData()).find((x) => x.id === value.id);
    if (!here) return write(value, null);
    const before = (was ?? here) as Record<string, unknown>;
    const keys = Object.keys(value).filter((k) => k !== "id" && !same((value as Record<string, unknown>)[k], before[k]));
    if (keys.length) write(value, keys);
  };
}

const actions: Actions = {
  ...basic,
  openDay: (float, by) => basic.openDay(float, by, !!useLink.getState().venue),
  send(orderId) {
    const d = getData();
    const at = whereIs(d, orderId);
    const ids = d.orders.find((o) => o.id === at)?.lines.filter((l) => !l.sentAt && !l.voided).map((l) => l.id) ?? [];
    return ids.length ? basic.send(orderId, ids) : 0;
  },
  fireNext(orderId) {
    const at = whereIs(getData(), orderId);
    const held = getData().tickets.filter((t) => t.orderId === at && t.status === "held");
    if (held.length) basic.fire(orderId, Math.min(...held.map((t) => t.course)));
  },
  toggleAvailable(id) {
    const i = getData().items.find((x) => x.id === id);
    if (i) basic.setOnSale(id, soldOut(i));
  },
  clock(staffId) {
    const dir = getData().shifts.some((x) => x.staffId === staffId && x.end == null) ? "out" : "in";
    basic.clockTo(staffId, dir);
    return dir;
  },
  saveCategory: saver((d) => d.categories, basic.saveCategory),
  saveItem: saver((d) => d.items, basic.saveItem),
  saveGroup: saver((d) => d.modifierGroups, basic.saveGroup),
  saveTable: saver((d) => d.tables, basic.saveTable),
  saveStaff: saver((d) => d.staff, basic.saveStaff),
  saveGuest: saver((d) => d.guests, basic.saveGuest),
  saveBooking: saver((d) => d.bookings, basic.saveBooking),
  resetDemo: () => replaceAll(createSeed()),
};

export const usePos = create<PosState>(() => ({ ...getData(), ...actions }));
watchData((d) => usePos.setState(d));

/** The order a screen is working on, wherever it is now: it may have been joined onto another. */
export function useOrder(id: string | null) {
  return usePos((s) => {
    if (!id) return null;
    const at = whereIs(s, id);
    return s.orders.find((o) => o.id === at) ?? null;
  });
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
