import type { Allergen } from "./types";

// What the till sends to the AI routes and what comes back. Shared by the browser and the server.

export interface OrderMenuItem {
  id: string;
  name: string;
  category: string;
  groups: { name: string; min: number; max: number; options: { id: string; name: string }[] }[];
}

export interface ReadOrderRequest {
  text: string;
  now: string; // local time as HH:MM, for "in 20 minutes"
  menu: OrderMenuItem[];
  tables: string[];
}

export interface ReadOrderLine {
  itemId: string;
  qty: number;
  optionIds: string[];
  note: string;
}

export interface ReadOrderResult {
  lines: ReadOrderLine[];
  unmatched: string[];
  orderType: "dine-in" | "takeaway" | "delivery" | "unknown";
  table: string;
  guests: number;
  customerName: string;
  phone: string;
  address: string;
  readyAt: string; // HH:MM or ""
  allergy: string;
  note: string;
}

/** What comes back for a recording: the words heard, and the order if they could be read. */
export interface SpokenOrderResult {
  heard: string;
  text: string; // what was typed before, with the words heard added
  order: ReadOrderResult | null;
}

export interface ReadMenuRequest {
  text: string;
  stations: string[];
}

export interface ReadMenuResult {
  categories: {
    name: string;
    station: string;
    course: number;
    items: { name: string; price: number; allergens: Allergen[] }[]; // price in the menu's own units, e.g. 12.5
  }[];
  plain?: boolean; // some of it was read without AI
}

export const LIMITS = {
  orderText: 4000,
  menuText: 20000,
  menuItems: 400,
  audioBytes: 8 * 1024 * 1024,
  audioSeconds: 60,
};
