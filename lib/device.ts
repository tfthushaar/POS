"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// Settings that belong to this screen, not to the restaurant.
interface Device {
  theme: "light" | "dark";
  kitchenSound: boolean;
  autoLockMin: number; // 0 means never
  setTheme(t: "light" | "dark"): void;
  setKitchenSound(v: boolean): void;
  setAutoLock(min: number): void;
}

export const useDevice = create<Device>()(
  persist(
    (set) => ({
      theme: "light",
      kitchenSound: true,
      autoLockMin: 0,
      setTheme: (theme) => set({ theme }),
      setKitchenSound: (kitchenSound) => set({ kitchenSound }),
      setAutoLock: (autoLockMin) => set({ autoLockMin }),
    }),
    { name: "pos-device", storage: createJSONStorage(() => localStorage) },
  ),
);
