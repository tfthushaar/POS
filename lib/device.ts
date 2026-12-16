"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// Settings that belong to this screen, not to the restaurant.
interface Device {
  theme: "light" | "dark";
  kitchenSound: boolean;
  station: string; // the one this kitchen screen shows, or "all"
  guestSound: boolean; // when a guest sends an order or calls
  autoLockMin: number; // 0 means never
  startDone: boolean; // the list of first steps has been put away
  setTheme(t: "light" | "dark"): void;
  setKitchenSound(v: boolean): void;
  setStation(v: string): void;
  setGuestSound(v: boolean): void;
  setAutoLock(min: number): void;
  setStartDone(v: boolean): void;
}

export const useDevice = create<Device>()(
  persist(
    (set) => ({
      theme: "light",
      kitchenSound: true,
      station: "all",
      guestSound: true,
      autoLockMin: 0,
      startDone: false,
      setTheme: (theme) => set({ theme }),
      setKitchenSound: (kitchenSound) => set({ kitchenSound }),
      setStation: (station) => set({ station }),
      setGuestSound: (guestSound) => set({ guestSound }),
      setAutoLock: (autoLockMin) => set({ autoLockMin }),
      setStartDone: (startDone) => set({ startDone }),
    }),
    { name: "pos-device", storage: createJSONStorage(() => localStorage) },
  ),
);
