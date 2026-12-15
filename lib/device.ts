"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// Settings that belong to this screen, not to the restaurant.
interface Device {
  theme: "light" | "dark";
  setTheme(t: "light" | "dark"): void;
}

export const useDevice = create<Device>()(
  persist(
    (set) => ({
      theme: "light",
      setTheme: (theme) => set({ theme }),
    }),
    { name: "pos-device", storage: createJSONStorage(() => localStorage) },
  ),
);
