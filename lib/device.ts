"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// Settings that belong to this screen, not to the restaurant.
interface Device {
  theme: "light" | "dark";
  kitchenSound: boolean;
  guestSound: boolean; // when a guest sends an order or calls
  autoLockMin: number; // 0 means never
  startDone: boolean; // the list of first steps has been put away
  setTheme(t: "light" | "dark"): void;
  setKitchenSound(v: boolean): void;
  setGuestSound(v: boolean): void;
  setAutoLock(min: number): void;
  setStartDone(v: boolean): void;
}

export const useDevice = create<Device>()(
  persist(
    (set) => ({
      theme: "light",
      kitchenSound: true,
      guestSound: true,
      autoLockMin: 0,
      startDone: false,
      setTheme: (theme) => set({ theme }),
      setKitchenSound: (kitchenSound) => set({ kitchenSound }),
      setGuestSound: (guestSound) => set({ guestSound }),
      setAutoLock: (autoLockMin) => set({ autoLockMin }),
      setStartDone: (startDone) => set({ startDone }),
    }),
    { name: "pos-device", storage: createJSONStorage(() => localStorage) },
  ),
);
