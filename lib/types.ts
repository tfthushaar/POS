// All money is held as integers in the currency's minor unit (pence, paise, cents; yen has none).

export type Role = "manager" | "server" | "kitchen";
export type OrderType = "dine-in" | "takeaway" | "delivery";
export type PayMethod = "cash" | "card" | "upi" | "other";

// The 14 allergens UK and EU law require food businesses to declare.
export const ALLERGENS = [
  "celery",
  "gluten",
  "crustaceans",
  "eggs",
  "fish",
  "lupin",
  "milk",
  "molluscs",
  "mustard",
  "nuts",
  "peanuts",
  "sesame",
  "soya",
  "sulphites",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export type RegionCode = "GB" | "IN" | "US" | "DE" | "AE" | "SG" | "JP" | "AU" | "custom";

export interface Settings {
  demo?: boolean; // the made-up restaurant, not a real one
  demoEnds?: number; // when the public demo starts again
  businessName: string;
  address: string;
  taxId: string;
  region: RegionCode;
  currency: string;
  locale: string;
  taxLabel: string;
  taxIdLabel: string;
  taxInclusive: boolean;
  taxRate: number; // percent, eat-in default
  takeawayTaxRate: number | null; // percent for takeaway and delivery; null means same as taxRate
  taxSplit: { label: string; share: number }[] | null; // printed breakdown, e.g. CGST and SGST
  serviceRate: number; // percent; 0 turns the service charge off
  serviceDefaultOn: boolean; // added to new eat-in orders
  serviceTaxable: boolean;
  serviceLabel: string;
  tipsEnabled: boolean;
  tipPresets: number[];
  roundingUnit: number; // minor units; 0 or 1 means none
  paymentMethods: PayMethod[];
  upiId: string;
  receiptFooter: string;
  stations: string[];
  discountApprovalOver: number; // percent; larger discounts need a manager
  prepTargetMin: number; // a kitchen ticket older than this is late
  coursing: boolean; // hold later courses until the server fires them
  guestTables: boolean; // guests can order from their own phone at the table
  guestCollection: boolean; // guests can order collection from their own phone
  guestAuto: boolean; // orders from guests go straight to the kitchen; an allergy always waits for staff
  collectionMin: number; // minutes a collection order usually takes
}

/** 0 goes straight away (drinks, sides on their own); 1 to 3 are courses in order. */
export const COURSES = ["Straight away", "Starters", "Mains", "Desserts"] as const;

export interface Category {
  id: string;
  name: string;
  station: string;
  course: number;
  taxRate: number | null; // overrides the eat-in rate
  takeawayTaxRate: number | null; // overrides the takeaway rate
}

export interface ModOption {
  id: string;
  name: string;
  price: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  min: number;
  max: number;
  options: ModOption[];
}

export interface Item {
  id: string;
  name: string;
  price: number;
  categoryId: string;
  available: boolean;
  stock: number | null; // portions left; null when not counted
  allergens: Allergen[];
  modifierGroupIds: string[];
}

export interface Table {
  id: string;
  name: string;
  seats: number;
}

export interface Staff {
  id: string;
  name: string;
  pin: string;
  role: Role;
  rate: number; // hourly pay in minor units; 0 when not set
}

export interface Shift {
  id: string;
  staffId: string;
  start: number;
  end: number | null;
}

export interface Guest {
  id: string;
  name: string;
  phone: string;
  allergy: string;
  note: string;
  createdAt: number;
  past?: { visits: number; spent: number; last: number }; // from orders old enough to be filed away
}

export interface Booking {
  id: string;
  name: string;
  phone: string;
  size: number;
  at: number; // booked time, or when they joined the waitlist
  quoteMin: number | null; // waitlist: minutes quoted
  tableId: string | null;
  note: string;
  status: "booked" | "waiting" | "seated" | "cancelled" | "no-show";
  orderId: string | null;
  createdAt: number;
}

export interface Audit {
  reason: string;
  by: string; // staff id
  approvedBy: string | null; // manager id when approval was needed
  at: number;
}

export interface LineMod {
  id: string;
  name: string;
  price: number;
}

export interface OrderLine {
  id: string;
  itemId: string;
  name: string;
  categoryId: string;
  station: string;
  unitPrice: number;
  qty: number;
  mods: LineMod[];
  note: string;
  rates: [number, number]; // tax percent [eat-in, takeaway], fixed when the line is added
  course: number;
  allergens: Allergen[];
  sentAt: number | null;
  round: number;
  voided: Audit | null;
  comp: Audit | null;
}

// Pricing rules copied onto each order so a closed bill never changes when settings do.
export interface Pricing {
  currency: string;
  locale: string;
  taxInclusive: boolean;
  taxLabel: string;
  taxSplit: { label: string; share: number }[] | null;
  serviceRate: number;
  serviceTaxable: boolean;
  serviceLabel: string;
  roundingUnit: number;
  defaultRates: [number, number];
}

export interface Discount {
  kind: "percent" | "amount";
  value: number; // percent, or minor units
  reason: string;
  by: string;
  approvedBy: string | null;
}

export interface Payment {
  id: string;
  method: PayMethod;
  amount: number; // applied to the bill
  tip: number; // on top of the bill
  tendered: number | null; // cash handed over
  at: number;
  by: string;
  lineIds?: string[]; // the items this payment was for, when the bill is split by item
}

/** So many of one line of an order. */
export interface LinePart {
  lineId: string;
  qty: number;
}

export interface Refund {
  id: string;
  amount: number;
  method: PayMethod;
  reason: string;
  by: string;
  approvedBy: string | null;
  at: number;
  dayId?: string; // the trading day the money went back, which may be later than the order's day
}

export interface Customer {
  name: string;
  phone: string;
  address: string;
}

export interface Order {
  id: string;
  number: number;
  dayId: string;
  type: OrderType;
  tableId: string | null;
  guests: number;
  customer: Customer;
  guestId: string | null;
  bookingId: string | null;
  readyBy: number | null; // takeaway or delivery promised time
  allergy: string;
  note: string;
  firedCourse: number; // highest course the kitchen may start
  lines: OrderLine[];
  discount: Discount | null;
  service: boolean;
  pricing: Pricing;
  payments: Payment[];
  refunds: Refund[];
  status: "open" | "paid" | "void";
  voidInfo: Audit | null;
  createdAt: number;
  closedAt: number | null;
  staffId: string;
  billPrintedAt: number | null;
}

export interface TicketItem {
  lineId: string;
  name: string;
  qty: number;
  mods: string[];
  note: string;
  done: boolean;
  voided: boolean;
}

export interface Ticket {
  id: string;
  orderId: string;
  orderNumber: number;
  label: string;
  station: string;
  round: number;
  course: number;
  allergy: string;
  note: string;
  readyBy: number | null;
  items: TicketItem[];
  createdAt: number; // when the kitchen could start: sent, or fired
  status: "held" | "new" | "ready" | "served";
  readyAt: number | null;
}

export interface CashMove {
  id: string;
  kind: "in" | "out";
  amount: number;
  reason: string;
  by: string;
  approvedBy: string | null;
  at: number;
}

export interface Day {
  id: string;
  number: number;
  openedAt: number;
  openedBy: string;
  float: number;
  cashMoves: CashMove[];
  orderSeq: number;
  closedAt: number | null;
  closedBy: string | null;
  counted: number | null;
}

/** An order a guest sent from their own phone. It becomes part of a normal order once accepted. */
export interface GuestOrder {
  id: string; // long and random: the guest's phone follows the order with it
  tableId: string | null; // null for collection
  name: string;
  phone: string;
  allergy: string;
  note: string;
  readyBy: number | null;
  lines: { itemId: string; optionIds: string[]; note: string; qty: number }[];
  at: number;
  status: "waiting" | "accepted" | "declined";
  reason: string; // why it was declined, or what had sold out
  answeredAt: number | null;
  orderId: string | null;
  lineIds: string[];
}

/** A guest at a table asked for someone, or for the bill. */
export interface GuestCall {
  id: string;
  tableId: string;
  kind: "help" | "bill";
  at: number;
}

export interface PosData {
  settings: Settings;
  categories: Category[];
  items: Item[];
  modifierGroups: ModifierGroup[];
  tables: Table[];
  staff: Staff[];
  orders: Order[];
  tickets: Ticket[];
  days: Day[];
  currentDayId: string | null;
  shifts: Shift[];
  guests: Guest[];
  bookings: Booking[];
  guestOrders: GuestOrder[];
  guestCalls: GuestCall[];
  /** Orders that became part of another one: old id to new id. Anything still meant for the old one follows. */
  moved: Record<string, string>;
}
