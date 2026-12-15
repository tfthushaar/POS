import { DEMO_MS } from "./mode";
import { rescale } from "./money";
import { REGIONS, type Region } from "./regions";
import { courseToFire, makeLine, modsFor, orderLabel, pricingFrom, ticketsFor, uid } from "./orders";
import { computeTotals } from "./totals";
import type {
  Allergen,
  Booking,
  Category,
  Day,
  Guest,
  GuestCall,
  GuestOrder,
  Item,
  ModifierGroup,
  Order,
  OrderType,
  PayMethod,
  PosData,
  Settings,
  Shift,
  Staff,
  Table,
  Ticket,
} from "./types";

const uk = REGIONS.find((r) => r.code === "GB")!;

export function defaultSettings(): Settings {
  return {
    demo: true,
    businessName: "Corner Kitchen",
    address: "12 High Street, London",
    taxId: "GB 123 4567 89",
    region: "GB",
    ...uk.settings,
    upiId: "",
    receiptFooter: uk.footer,
    stations: ["Kitchen", "Bar"],
    discountApprovalOver: 10,
    prepTargetMin: 15,
    coursing: true,
    guestTables: false,
    guestCollection: false,
    guestAuto: false,
    collectionMin: 20,
  };
}

type Row = [name: string, pence: number, allergens: Allergen[], groups?: string[], stock?: number];

const GROUPS: ModifierGroup[] = [
  {
    id: "g-cook",
    name: "Cooking",
    min: 1,
    max: 1,
    options: [
      { id: "o-rare", name: "Rare", price: 0 },
      { id: "o-medrare", name: "Medium rare", price: 0 },
      { id: "o-med", name: "Medium", price: 0 },
      { id: "o-well", name: "Well done", price: 0 },
    ],
  },
  {
    id: "g-spice",
    name: "Spice",
    min: 1,
    max: 1,
    options: [
      { id: "o-mild", name: "Mild", price: 0 },
      { id: "o-medspice", name: "Medium", price: 0 },
      { id: "o-hot", name: "Hot", price: 0 },
    ],
  },
  {
    id: "g-extras",
    name: "Extras",
    min: 0,
    max: 3,
    options: [
      { id: "o-cheese", name: "Cheese", price: 150 },
      { id: "o-bacon", name: "Bacon", price: 200 },
      { id: "o-egg", name: "Fried egg", price: 150 },
    ],
  },
  {
    id: "g-sauce",
    name: "Sauce",
    min: 0,
    max: 1,
    options: [
      { id: "o-pepper", name: "Peppercorn sauce", price: 250 },
      { id: "o-bearn", name: "Bearnaise", price: 250 },
    ],
  },
  {
    id: "g-milk",
    name: "Milk",
    min: 0,
    max: 1,
    options: [
      { id: "o-oat", name: "Oat milk", price: 40 },
      { id: "o-soy", name: "Soy milk", price: 40 },
    ],
  },
];

const MENU: { name: string; station: string; course: number; rows: Row[] }[] = [
  {
    name: "Starters",
    station: "Kitchen",
    course: 1,
    rows: [
      ["Soup of the day", 650, ["celery", "milk", "gluten"]],
      ["Burrata and tomato", 900, ["milk"]],
      ["Salt and pepper calamari", 850, ["molluscs", "gluten"]],
      ["Chicken wings", 750, ["celery", "mustard"]],
    ],
  },
  {
    name: "Mains",
    station: "Kitchen",
    course: 2,
    rows: [
      ["Fish and chips", 1650, ["fish", "gluten"]],
      ["Beef burger", 1500, ["gluten", "milk", "eggs", "sesame", "mustard"], ["g-cook", "g-extras"]],
      ["Chicken tikka masala", 1550, ["milk", "nuts"], ["g-spice"]],
      ["Mushroom risotto", 1400, ["milk", "celery"]],
      ["Sirloin steak", 2600, ["milk", "eggs"], ["g-cook", "g-sauce"]],
      ["Pie of the day", 1600, ["gluten", "eggs", "milk", "celery"], [], 6],
    ],
  },
  {
    name: "Sides",
    station: "Kitchen",
    course: 2,
    rows: [
      ["Chips", 400, []],
      ["Sweet potato fries", 450, []],
      ["Garden salad", 400, ["mustard"]],
      ["Garlic bread", 400, ["gluten", "milk"]],
    ],
  },
  {
    name: "Desserts",
    station: "Kitchen",
    course: 3,
    rows: [
      ["Sticky toffee pudding", 750, ["gluten", "milk", "eggs"], [], 5],
      ["Chocolate brownie", 650, ["gluten", "milk", "eggs", "nuts"]],
      ["Ice cream", 550, ["milk"]],
    ],
  },
  {
    name: "Hot drinks",
    station: "Bar",
    course: 0,
    rows: [
      ["Flat white", 340, ["milk"], ["g-milk"]],
      ["Cappuccino", 340, ["milk"], ["g-milk"]],
      ["Americano", 300, []],
      ["Breakfast tea", 280, []],
    ],
  },
  {
    name: "Soft drinks",
    station: "Bar",
    course: 0,
    rows: [
      ["Sparkling water", 250, []],
      ["Lemonade", 320, []],
      ["Cola", 300, []],
      ["Orange juice", 350, []],
    ],
  },
  {
    name: "Beer and wine",
    station: "Bar",
    course: 0,
    rows: [
      ["Lager, pint", 580, ["gluten"]],
      ["Pale ale, pint", 620, ["gluten"]],
      ["House red, 175ml", 750, ["sulphites"]],
      ["House white, 175ml", 750, ["sulphites"]],
      ["Prosecco, 125ml", 800, ["sulphites"]],
    ],
  },
];

export function seedMenu(): { categories: Category[]; items: Item[]; modifierGroups: ModifierGroup[] } {
  const categories: Category[] = [];
  const items: Item[] = [];
  for (const c of MENU) {
    const cat: Category = { id: uid(), name: c.name, station: c.station, course: c.course, taxRate: null, takeawayTaxRate: null };
    categories.push(cat);
    for (const [name, price, allergens, groups, stock] of c.rows) {
      items.push({
        id: uid(),
        name,
        price,
        categoryId: cat.id,
        available: true,
        stock: stock ?? null,
        allergens,
        modifierGroupIds: groups ?? [],
      });
    }
  }
  return { categories, items, modifierGroups: structuredClone(GROUPS) };
}

function seedTables(): Table[] {
  const seats = [2, 2, 4, 4, 4, 6, 2, 2, 4, 4, 8, 6];
  return seats.map((n, i) => ({ id: uid(), name: String(i + 1), seats: n }));
}

function seedStaff(): Staff[] {
  return [
    { id: uid(), name: "Alex", pin: "1234", role: "manager", rate: 1600 },
    { id: uid(), name: "Sam", pin: "1111", role: "server", rate: 1271 },
    { id: uid(), name: "Kitchen", pin: "0000", role: "kitchen", rate: 1400 },
    { id: uid(), name: "Mia", pin: "2222", role: "server", rate: 1271 },
  ];
}

/** Small deterministic random generator so the demo day looks the same each time. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rounds a time up to the next quarter hour, the way bookings are taken. */
function quarter(ts: number): number {
  const q = 15 * 60_000;
  return Math.ceil(ts / q) * q;
}

/** A real restaurant on its first day: its own name, its manager and its tables, and nothing made up. */
export function newRestaurant(a: {
  name: string;
  region: Region["code"];
  person: string;
  pin: string;
  tables: number;
  menu: "example" | "empty";
}): { data: PosData; manager: string } {
  const region = REGIONS.find((r) => r.code === a.region) ?? uk;
  const { demo: _, ...base } = defaultSettings();
  const settings: Settings = { ...base, ...region.settings, region: region.code, businessName: a.name, address: "", taxId: "", receiptFooter: region.footer };
  const manager: Staff = { id: uid(), name: a.person, pin: a.pin, role: "manager", rate: 0 };
  const menu = a.menu === "example" ? seedMenu() : { categories: [], items: [], modifierGroups: [] };
  // The example is priced in pounds. Elsewhere the numbers are kept and only the decimals follow the currency.
  for (const i of menu.items) Object.assign(i, { price: rescale(i.price, "GBP", settings.currency), stock: null });
  for (const g of menu.modifierGroups) for (const o of g.options) o.price = rescale(o.price, "GBP", settings.currency);
  for (const c of menu.categories) {
    const rates = region.stationRates?.[c.station];
    if (rates) Object.assign(c, { taxRate: rates[0], takeawayTaxRate: rates[1] });
  }
  return {
    manager: manager.id,
    data: {
      settings,
      ...menu,
      tables: Array.from({ length: a.tables }, (_, i) => ({ id: uid(), name: String(i + 1), seats: 4 })),
      staff: [manager],
      orders: [],
      tickets: [],
      days: [],
      currentDayId: null,
      shifts: [],
      guests: [],
      bookings: [],
      guestOrders: [],
      guestCalls: [],
      moved: {},
    },
  };
}

export function createSeed(now = Date.now()): PosData {
  const settings: Settings = { ...defaultSettings(), demoEnds: now + DEMO_MS, guestTables: true, guestCollection: true };
  const { categories, items, modifierGroups } = seedMenu();
  const tables = seedTables();
  const staff = seedStaff();
  const [manager, server, cook, second] = staff;
  const rand = rng(20261215);
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];

  const PAST = 6; // days already traded and closed, so reports have something to look back on
  const day: Day = {
    id: uid(),
    number: PAST + 1,
    openedAt: now - 4 * 3600_000,
    openedBy: manager.id,
    float: 15000,
    cashMoves: [
      { id: uid(), kind: "out", amount: 1200, reason: "Milk from the corner shop", by: manager.id, approvedBy: manager.id, at: now - 3 * 3600_000 },
    ],
    orderSeq: 0,
    closedAt: null,
    closedBy: null,
    counted: null,
  };

  const shifts: Shift[] = [
    { id: uid(), staffId: manager.id, start: day.openedAt - 20 * 60_000, end: null },
    { id: uid(), staffId: server.id, start: day.openedAt - 5 * 60_000, end: null },
    { id: uid(), staffId: cook.id, start: day.openedAt - 45 * 60_000, end: null },
    { id: uid(), staffId: second.id, start: day.openedAt + 60 * 60_000, end: null },
  ];

  const guests: Guest[] = [
    { id: uid(), name: "Jordan", phone: "07700 900123", allergy: "", note: "Likes extra vinegar", createdAt: now - 40 * 86400_000 },
    { id: uid(), name: "Priya Patel", phone: "07700 900456", allergy: "Sesame", note: "", createdAt: now - 20 * 86400_000 },
    { id: uid(), name: "Tom Okafor", phone: "07700 900789", allergy: "", note: "Birthday in March", createdAt: now - 9 * 86400_000 },
  ];

  const catOf = (item: Item) => categories.find((c) => c.id === item.categoryId);
  const byName = (name: string) => items.find((i) => i.name === name)!;
  const food = items.filter((i) => ["Starters", "Mains", "Sides", "Desserts"].includes(catOf(i)!.name) && i.stock == null);
  const drinks = items.filter((i) => !["Starters", "Mains", "Sides", "Desserts"].includes(catOf(i)!.name));

  const orders: Order[] = [];
  const tickets: Ticket[] = [];

  function newOrder(type: OrderType, at: number, tableId: string | null, guestsN: number, on = day): Order {
    on.orderSeq += 1;
    return {
      id: uid(),
      number: on.orderSeq,
      dayId: on.id,
      type,
      tableId,
      guests: guestsN,
      customer: { name: "", phone: "", address: "" },
      guestId: null,
      bookingId: null,
      readyBy: null,
      allergy: "",
      note: "",
      firedCourse: 0,
      lines: [],
      discount: null,
      service: type === "dine-in" && settings.serviceDefaultOn && settings.serviceRate > 0,
      pricing: pricingFrom(settings),
      payments: [],
      refunds: [],
      status: "open",
      voidInfo: null,
      createdAt: at,
      closedAt: null,
      staffId: server.id,
      billPrintedAt: null,
    };
  }

  function add(o: Order, item: Item, qty = 1, optionIds: string[] = [], note = "") {
    const required = modifierGroups.filter((g) => item.modifierGroupIds.includes(g.id) && g.min > 0);
    const ids = [...optionIds];
    for (const g of required) {
      if (!g.options.some((x) => ids.includes(x.id))) ids.push(g.options[Math.min(1, g.options.length - 1)].id);
    }
    o.lines.push(makeLine({ item, category: catOf(item), settings, mods: modsFor(item, modifierGroups, ids), note, qty }));
    if (item.stock != null) item.stock = Math.max(0, item.stock - qty);
  }

  /** Sends what is unsent, holding later courses the way the till does. */
  function send(o: Order, at: number, coursing = settings.coursing): Ticket[] {
    const sending = o.lines.filter((l) => !l.sentAt);
    const fired = courseToFire(o, sending, tickets, coursing);
    o.firedCourse = fired;
    const made = ticketsFor(o, sending.map((l) => l.id), orderLabel(o, tables), at, fired, coursing);
    const round = made[0]?.round ?? 1;
    for (const l of sending) {
      l.sentAt = at;
      l.round = round;
    }
    return made;
  }

  function fire(o: Order, course: number, at: number, list: Ticket[]) {
    o.firedCourse = course;
    for (const t of list) if (t.orderId === o.id && t.status === "held" && t.course <= course) { t.status = "new"; t.createdAt = at; }
  }

  function ready(list: Ticket[], at: number, station?: string, served = false) {
    for (const t of list) {
      if (station && t.station !== station) continue;
      if (t.status !== "new") continue;
      t.status = served ? "served" : "ready";
      t.readyAt = at;
      t.items.forEach((i) => (i.done = true));
    }
  }

  function pay(o: Order, at: number, method: PayMethod, tipPct = 0) {
    const t = computeTotals(o);
    const tip = Math.round((t.total * tipPct) / 100);
    o.payments.push({
      id: uid(),
      method,
      amount: t.total,
      tip,
      tendered: method === "cash" ? Math.ceil((t.total + tip) / 500) * 500 : null,
      at,
      by: o.staffId,
    });
    o.status = "paid";
    o.closedAt = at;
  }

  /** A stretch of ordinary trade: `finished` orders, taken and paid between `from` and `to`. */
  function trade(on: Day, from: number, to: number, finished: number) {
    for (let n = 0; n < finished; n++) {
      const at = from + Math.floor(((to - from) * n) / finished);
      const type: OrderType = n % 11 === 8 ? "delivery" : n % 5 === 3 ? "takeaway" : "dine-in";
      const table = type === "dine-in" ? pick(tables) : null;
      const size = table ? Math.max(1, Math.min(table.seats, 1 + Math.floor(rand() * table.seats))) : 1;
      const o = newOrder(type, at, table?.id ?? null, size, on);
      // A second server comes in for the busy middle of the day.
      if (n > finished * 0.36 && n < finished * 0.8 && n % 5 < 3) o.staffId = second.id;
      if (type === "delivery") {
        o.customer = { name: guests[2].name, phone: guests[2].phone, address: "4 Mill Lane" };
        o.guestId = guests[2].id;
      }
      if (type === "takeaway") {
        const g = n % 2 === 0 ? guests[0] : null;
        o.customer.name = g ? g.name : pick(["Mei", "Sophie", "Dan"]);
        if (g) { o.customer.phone = g.phone; o.guestId = g.id; }
      }
      for (let g = 0; g < size; g++) {
        add(o, pick(food));
        if (rand() > 0.35) add(o, pick(drinks));
      }
      if (rand() > 0.6) add(o, pick(food.filter((i) => catOf(i)!.name === "Sides")));
      send(o, at + 60_000, false);
      if (n === 4) o.lines[0].comp = { reason: "Quality issue", by: server.id, approvedBy: manager.id, at: at + 30 * 60_000 };
      if (n === 7) o.discount = { kind: "percent", value: 10, reason: "Regular guest", by: server.id, approvedBy: null };
      if (n === 9 && o.lines.length > 1) o.lines[o.lines.length - 1].voided = { reason: "Wrong item", by: server.id, approvedBy: manager.id, at: at + 2 * 60_000 };
      const method: PayMethod = n % 4 === 1 ? "cash" : "card";
      const paidAt = Math.min(to + 49 * 60_000, at + (35 + Math.floor(rand() * 40)) * 60_000);
      pay(o, paidAt, method, type === "takeaway" && n % 2 === 0 ? 10 : 0);
      if (n === 11) {
        o.refunds.push({ id: uid(), amount: 400, method: o.payments[0].method, reason: "Quality issue", by: server.id, approvedBy: manager.id, at: o.closedAt! + 5 * 60_000 });
      }
      orders.push(o);
    }
  }

  const days: Day[] = [];
  for (let back = PAST; back > 0; back--) {
    const openedAt = day.openedAt - back * 86400_000;
    const closedAt = openedAt + 10 * 3600_000;
    const past: Day = { id: uid(), number: PAST + 1 - back, openedAt, openedBy: manager.id, float: 15000, cashMoves: [], orderSeq: 0, closedAt, closedBy: manager.id, counted: null };
    trade(past, openedAt + 30 * 60_000, closedAt - 90 * 60_000, 34 + Math.floor(rand() * 12));
    const cash = orders.filter((o) => o.dayId === past.id).flatMap((o) => [...o.payments.filter((p) => p.method === "cash").map((p) => p.amount + p.tip), ...o.refunds.filter((r) => r.method === "cash").map((r) => -r.amount)]);
    past.counted = past.float + cash.reduce((s, n) => s + n, 0) + pick([0, 0, -50, 100, -200]);
    // The kitchen starts first, the server leaves last, and the manager does the middle of the day.
    [cook, server, manager].forEach((s, i) => shifts.push({ id: uid(), staffId: s.id, start: openedAt + (i * 70 - 20) * 60_000, end: closedAt - (i === 2 ? 150 : 100 - i * 90) * 60_000 }));
    shifts.push({ id: uid(), staffId: second.id, start: openedAt + 3 * 3600_000, end: closedAt - 2.5 * 3600_000 });
    days.push(past);
  }
  days.push(day);

  // Today so far, then what is going on right now.
  trade(day, day.openedAt + 15 * 60_000, now - 50 * 60_000, 24);

  // Table 3: starters eaten, mains cooking for 12 minutes.
  const t3 = newOrder("dine-in", now - 38 * 60_000, tables[2].id, 2);
  add(t3, byName("Burrata and tomato"));
  add(t3, byName("Sirloin steak"), 1, ["o-medrare", "o-pepper"]);
  add(t3, byName("Fish and chips"));
  add(t3, byName("House red, 175ml"), 2);
  const t3t = send(t3, now - 34 * 60_000);
  ready(t3t, now - 30 * 60_000, "Bar", true);
  ready(t3t.filter((t) => t.course === 1), now - 24 * 60_000, undefined, true);
  fire(t3, 2, now - 12 * 60_000, t3t);
  orders.push(t3);
  tickets.push(...t3t);

  // Table 7: a nut allergy, mains cooking, drinks ready at the bar.
  const t7 = newOrder("dine-in", now - 12 * 60_000, tables[6].id, 2);
  t7.allergy = "Nut allergy";
  add(t7, byName("Mushroom risotto"));
  add(t7, byName("Beef burger"), 1, ["o-well", "o-cheese"], "No sesame bun");
  add(t7, byName("Lemonade"), 2);
  const t7t = send(t7, now - 7 * 60_000);
  ready(t7t, now - 5 * 60_000, "Bar");
  orders.push(t7);
  tickets.push(...t7t);

  // Table 9: starters cooking, mains held until the server fires them.
  const t9 = newOrder("dine-in", now - 6 * 60_000, tables[8].id, 2);
  add(t9, byName("Soup of the day"), 2);
  add(t9, byName("Pie of the day"));
  add(t9, byName("Fish and chips"));
  add(t9, byName("Sparkling water"));
  const t9t = send(t9, now - 3 * 60_000);
  orders.push(t9);
  tickets.push(...t9t);

  // Table 11: finished eating, bill on the table.
  const t11 = newOrder("dine-in", now - 75 * 60_000, tables[10].id, 5);
  add(t11, byName("Chicken tikka masala"), 2, ["o-medspice"]);
  add(t11, byName("Pie of the day"), 2);
  add(t11, byName("Garden salad"));
  add(t11, byName("Lager, pint"), 3);
  add(t11, byName("Sticky toffee pudding"), 2);
  const t11t = send(t11, now - 70 * 60_000, false);
  ready(t11t, now - 50 * 60_000, undefined, true);
  t11.billPrintedAt = now - 4 * 60_000;
  orders.push(t11);

  // A takeaway for a regular, due in 15 minutes.
  const away = newOrder("takeaway", now - 4 * 60_000, null, 1);
  away.customer = { name: guests[0].name, phone: guests[0].phone, address: "" };
  away.guestId = guests[0].id;
  away.readyBy = quarter(now + 10 * 60_000);
  add(away, byName("Fish and chips"), 2);
  add(away, byName("Chips"));
  tickets.push(...send(away, now - 3 * 60_000));
  orders.push(away);

  // A delivery for later, taken by phone and not sent to the kitchen yet.
  const drop = newOrder("delivery", now - 2 * 60_000, null, 1);
  drop.customer = { name: guests[2].name, phone: guests[2].phone, address: "4 Mill Lane" };
  drop.guestId = guests[2].id;
  drop.readyBy = quarter(now + 50 * 60_000);
  add(drop, byName("Chicken tikka masala"), 1, ["o-hot"]);
  add(drop, byName("Garlic bread"));
  orders.push(drop);

  const bookings: Booking[] = [
    { id: uid(), name: "Hannah", phone: "07700 900345", size: 2, at: quarter(now - 150 * 60_000), quoteMin: null, tableId: null, note: "", status: "no-show", orderId: null, createdAt: now - 2 * 86400_000 },
    { id: uid(), name: "Okoro family", phone: "07700 900678", size: 8, at: quarter(now + 24 * 3600_000), quoteMin: null, tableId: tables[10].id, note: "High chair", status: "booked", orderId: null, createdAt: now - 4 * 86400_000 },
    { id: uid(), name: "Priya Patel", phone: guests[1].phone, size: 4, at: quarter(now + 40 * 60_000), quoteMin: null, tableId: tables[3].id, note: "Window if possible", status: "booked", orderId: null, createdAt: now - 3 * 86400_000 },
    { id: uid(), name: "Tom Okafor", phone: guests[2].phone, size: 6, at: quarter(now + 100 * 60_000), quoteMin: null, tableId: tables[5].id, note: "Birthday", status: "booked", orderId: null, createdAt: now - 86400_000 },
    { id: uid(), name: "Mei", phone: "", size: 2, at: now - 6 * 60_000, quoteMin: 15, tableId: null, note: "", status: "waiting", orderId: null, createdAt: now - 6 * 60_000 },
  ];

  // Guests on their own phones: one table and one collection waiting to be checked, and a table asking to pay.
  const ask = (g: Pick<GuestOrder, "tableId" | "name" | "phone" | "allergy" | "note" | "readyBy" | "lines" | "at">): GuestOrder => ({ id: uid(24), status: "waiting", reason: "", answeredAt: null, orderId: null, lineIds: [], ...g });
  const want = (name: string, qty = 1, optionIds: string[] = [], note = "") => ({ itemId: byName(name).id, optionIds, note, qty });
  const guestOrders: GuestOrder[] = [
    ask({ tableId: tables[2].id, name: "", phone: "", allergy: "", note: "", readyBy: null, at: now - 60_000, lines: [want("House red, 175ml", 2), want("Garlic bread")] }),
    ask({ tableId: null, name: "Sophie", phone: "07700 900222", allergy: "Milk", note: "", readyBy: quarter(now + 30 * 60_000), at: now - 2 * 60_000, lines: [want("Chicken tikka masala", 1, ["o-mild"]), want("Chips")] }),
  ];
  const guestCalls: GuestCall[] = [{ id: uid(), tableId: tables[8].id, kind: "help", at: now - 60_000 }];

  return {
    settings,
    categories,
    items,
    modifierGroups,
    tables,
    staff,
    orders,
    tickets,
    days,
    currentDayId: day.id,
    shifts,
    guests,
    bookings,
    guestOrders,
    guestCalls,
    moved: {},
  };
}
