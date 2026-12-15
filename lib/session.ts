"use client";

import { useEffect, useState } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { usePos } from "./store";
import type { Staff } from "./types";

// Per screen, not shared: the kitchen screen and the till can be signed in as different people.
interface Session {
  staffId: string | null;
  orderId: string | null; // the order open on this till
  signIn(id: string): void;
  signOut(): void;
  setOrder(id: string | null): void;
}

export const useSession = create<Session>()(
  persist(
    (set) => ({
      staffId: null,
      orderId: null,
      signIn: (id) => set({ staffId: id }),
      signOut: () => set({ staffId: null, orderId: null }),
      setOrder: (id) => set({ orderId: id }),
    }),
    {
      name: "pos-session",
      storage: createJSONStorage(() => sessionStorage),
      partialize: (s) => ({ staffId: s.staffId, orderId: s.orderId }),
    },
  ),
);

export function useMe(): Staff | null {
  const id = useSession((s) => s.staffId);
  return usePos((s) => s.staff.find((x) => x.id === id) ?? null);
}

/** Current time, refreshed on an interval, for timers on screen. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
