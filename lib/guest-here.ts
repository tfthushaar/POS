"use client";

import { now } from "./clock";
import { dispatch, getData, start, useLink, watchData } from "./engine";
import { guestView, readAsk, type GuestView } from "./guest";
import type { Guest } from "./guest-source";

// The guest's page when it is opened on the till itself, to see what guests see. It works on the data in
// this browser, with the same view and the same checks as the server uses for real guests.

/** The table a customer sits down at: a free one, number 5 if it can be. */
export function customerTable(): string | null {
  const { tables, orders } = getData();
  const free = tables.filter((t) => !orders.some((o) => o.status === "open" && o.tableId === t.id));
  return (free.find((t) => t.name === "5") ?? free[0] ?? tables[0])?.id ?? null;
}

export function openHere(tableId: string | null, ids: () => string[], show: (v: GuestView | null) => void): Guest {
  const look = () => {
    const { stage, venue } = useLink.getState();
    // A linked restaurant has a real address for this; use it, so what is seen is the real thing.
    if (venue) return location.replace(`/g/${venue}${tableId ? `/${tableId}` : ""}`);
    if (stage === "ready") show(guestView(getData(), tableId, ids(), now()));
    if (stage === "welcome") show(null);
  };
  watchData(look);
  useLink.subscribe(look);
  start();
  look();
  return {
    refresh: async () => look(),
    async order(ask) {
      const asked = readAsk(getData(), ask, now());
      if ("error" in asked) throw new Error(asked.error);
      dispatch("guestOrder", [asked.ok]);
    },
    async call(kind) {
      if (tableId) dispatch("guestCall", [tableId, kind]);
    },
  };
}
