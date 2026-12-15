"use client";

import type { GuestAsk, GuestView } from "./guest";
import { within } from "./signal";

/** What the guest's page can do, whether the answers come from the server or from this browser. */
export interface Guest {
  refresh(): Promise<void>;
  order(ask: GuestAsk): Promise<void>;
  call(kind: "help" | "bill"): Promise<void>;
}

const LOST = "Could not reach the restaurant. Check your connection and try again.";

async function read(res: Response): Promise<GuestView> {
  const body = (await res.json().catch(() => ({}))) as GuestView & { error?: string };
  if (!res.ok) throw new Error(body.error || LOST);
  return body;
}

export function openVenue(venue: string, tableId: string | null, ids: () => string[], show: (v: GuestView | null) => void): Guest {
  let asked = 0;
  const post = async (body: object) => {
    const mine = ++asked;
    const res = await fetch("/api/guest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ v: venue, t: tableId, o: ids(), ...body }),
      signal: within(15_000),
    }).catch(() => {
      throw new Error(LOST);
    });
    const view = await read(res);
    if (mine === asked) show(view);
  };
  return {
    async refresh() {
      const mine = ++asked;
      const q = new URLSearchParams({ v: venue, ...(tableId ? { t: tableId } : {}), o: ids().join(",") });
      const res = await fetch(`/api/guest?${q}`, { cache: "no-store", signal: within(15_000) }).catch(() => null);
      // A newer answer may have overtaken this one.
      if (!res || mine !== asked) return;
      if (res.status === 404) return show(null);
      if (res.ok) show(await read(res));
    },
    order: (order) => post({ do: "order", order }),
    call: (kind) => post({ do: "call", kind }),
  };
}
