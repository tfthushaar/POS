import { REGIONS } from "./regions";
import { makeLine, modsFor, orderLabel, pricingFrom, ticketsFor, uid } from "./orders";
import { computeTotals } from "./totals";
import type {
  Allergen,
  Category,
  Day,
  Item,
  ModifierGroup,
  Order,
  OrderType,
  PayMethod,
  PosData,
  Settings,
  Staff,
  Table,
  Ticket,
} from "./types";

const uk = REGIONS.find((r) => r.code === "GB")!;

export function defaultSettings(): Settings {
  return {
    businessName: "Corner Kitchen",
    address: "12 High Street, London",
    taxId: "GB 123 4567 89",
    region: "GB",
    ...uk.settings,
    upiId: "",
    receiptFooter: "Thank you. Service charge is optional and goes to the team in full.",
    stations: ["Kitchen", "Bar"],
    discountApprovalOver: 10,
    prepTargetMin: 15,
  };
}

type Row = [name: string, pence: number, allergens: Allergen[], groups?: string[]];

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

const MENU: { name: string; station: string; rows: Row[] }[] = [
  {
    name: "Starters",
    station: "Kitchen",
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
    rows: [
      ["Fish and chips", 1650, ["fish", "gluten"]],
      ["Beef burger", 1500, ["gluten", "milk", "eggs", "sesame", "mustard"], ["g-cook", "g-extras"]],
      ["Chicken tikka masala", 1550, ["milk", "nuts"], ["g-spice"]],
      ["Mushroom risotto", 1400, ["milk", "celery"]],
      ["Sirloin steak", 2600, ["milk", "eggs"], ["g-cook", "g-sauce"]],
      ["Pie of the day", 1600, ["gluten", "eggs", "milk", "celery"]],
    ],
  },
  {
    name: "Sides",
    station: "Kitchen",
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
    rows: [
      ["Sticky toffee pudding", 750, ["gluten", "milk", "eggs"]],
      ["Chocolate brownie", 650, ["gluten", "milk", "eggs", "nuts"]],
      ["Ice cream", 550, ["milk"]],
    ],
  },
  {
    name: "Hot drinks",
    station: "Bar",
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
    const cat: Category = { id: uid(), name: c.name, station: c.station, taxRate: null, takeawayTaxRate: null };
    categories.push(cat);
    for (const [name, price, allergens, groups] of c.rows) {
      items.push({
        id: uid(),
        name,
        price,
        categoryId: cat.id,
        available: true,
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
    { id: uid(), name: "Alex", pin: "1234", role: "manager" },
    { id: uid(), name: "Sam", pin: "1111", role: "server" },
    { id: uid(), name: "Kitchen", pin: "0000", role: "kitchen" },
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

export function createSeed(now = Date.now()): PosData {
  const settings = defaultSettings();
  const { categories, items, modifierGroups } = seedMenu();
  const tables = seedTables();
  const staff = seedStaff();
  const [manager, server] = staff;
  const rand = rng(20261215);
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];

  const day: Day = {
    id: uid(),
    number: 1,
    openedAt: now - 4 * 3600_000,
    openedBy: manager.id,
    float: 15000,
    cashMoves: [
      { id: uid(), kind: "out", amount: 1200, reason: "Milk from the corner shop", by: manager.id, approvedBy: null, at: now - 3 * 3600_000 },
    ],
    orderSeq: 0,
    closedAt: null,
    closedBy: null,
    counted: null,
  };

  const catOf = (item: Item) => categories.find((c) => c.id === item.categoryId);
  const byName = (name: string) => items.find((i) => i.name === name)!;
  const food = items.filter((i) => ["Starters", "Mains", "Sides", "Desserts"].includes(catOf(i)!.name));
  const drinks = items.filter((i) => !food.includes(i));

  function newOrder(type: OrderType, at: number, tableId: string | null, guests: number): Order {
    day.orderSeq += 1;
    return {
      id: uid(),
      number: day.orderSeq,
      dayId: day.id,
      type,
      tableId,
      guests,
      customer: { name: "", phone: "", address: "" },
      allergy: "",
      note: "",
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
  }

  function send(o: Order, at: number): Ticket[] {
    const ids = o.lines.filter((l) => !l.sentAt).map((l) => l.id);
    const label = orderLabel(o, tables);
    const made = ticketsFor(o, ids, label, at);
    const round = made[0]?.round ?? 1;
    for (const l of o.lines) if (ids.includes(l.id)) { l.sentAt = at; l.round = round; }
    return made;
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
      by: server.id,
    });
    o.status = "paid";
    o.closedAt = at;
  }

  const orders: Order[] = [];
  const tickets: Ticket[] = [];

  // Finished orders spread across the afternoon.
  const start = day.openedAt + 15 * 60_000;
  const span = now - 50 * 60_000 - start;
  const finished = 16;
  for (let n = 0; n < finished; n++) {
    const at = start + Math.floor((span * n) / finished);
    const type: OrderType = n % 5 === 3 ? "takeaway" : "dine-in";
    const table = type === "dine-in" ? pick(tables) : null;
    const guests = table ? Math.max(1, Math.min(table.seats, 1 + Math.floor(rand() * table.seats))) : 1;
    const o = newOrder(type, at, table?.id ?? null, guests);
    if (type === "takeaway") o.customer.name = pick(["Jordan", "Priya", "Tom", "Mei"]);
    for (let g = 0; g < guests; g++) {
      add(o, pick(food));
      if (rand() > 0.35) add(o, pick(drinks));
    }
    if (rand() > 0.6) add(o, pick(food.filter((i) => catOf(i)!.name === "Sides")));
    send(o, at + 60_000);
    if (n === 4) o.lines[0].comp = { reason: "Sent back, too salty", by: server.id, approvedBy: manager.id, at: at + 30 * 60_000 };
    if (n === 7) o.discount = { kind: "percent", value: 10, reason: "Regular guest", by: server.id, approvedBy: null };
    if (n === 9 && o.lines.length > 1) o.lines[o.lines.length - 1].voided = { reason: "Rang in twice", by: server.id, approvedBy: manager.id, at: at + 2 * 60_000 };
    const method: PayMethod = n % 4 === 1 ? "cash" : "card";
    const paidAt = Math.min(now - 60_000, at + (35 + Math.floor(rand() * 40)) * 60_000);
    pay(o, paidAt, method, type === "takeaway" && n % 2 === 0 ? 10 : 0);
    if (n === 11) {
      o.refunds.push({ id: uid(), amount: 400, method: o.payments[0].method, reason: "Chips arrived cold", by: server.id, approvedBy: manager.id, at: o.closedAt! + 5 * 60_000 });
    }
    orders.push(o);
  }

  // Tables still sitting, so the floor and the kitchen have something on them.
  const t3 = newOrder("dine-in", now - 31 * 60_000, tables[2].id, 2);
  add(t3, byName("Sirloin steak"), 1, ["o-medrare", "o-pepper"]);
  add(t3, byName("Fish and chips"));
  add(t3, byName("House red, 175ml"), 2);
  const t3tickets = send(t3, now - 19 * 60_000);
  for (const t of t3tickets) if (t.station === "Bar") { t.status = "ready"; t.readyAt = now - 16 * 60_000; t.items.forEach((i) => (i.done = true)); }
  orders.push(t3);
  tickets.push(...t3tickets);

  const t7 = newOrder("dine-in", now - 12 * 60_000, tables[6].id, 2);
  t7.allergy = "Nut allergy";
  add(t7, byName("Mushroom risotto"));
  add(t7, byName("Beef burger"), 1, ["o-well", "o-cheese"], "No sesame bun");
  add(t7, byName("Lemonade"), 2);
  const t7tickets = send(t7, now - 7 * 60_000);
  for (const t of t7tickets) if (t.station === "Bar") { t.status = "ready"; t.readyAt = now - 5 * 60_000; t.items.forEach((i) => (i.done = true)); }
  orders.push(t7);
  tickets.push(...t7tickets);

  const t11 = newOrder("dine-in", now - 75 * 60_000, tables[10].id, 5);
  add(t11, byName("Chicken tikka masala"), 2, ["o-medspice"]);
  add(t11, byName("Pie of the day"), 2);
  add(t11, byName("Garden salad"));
  add(t11, byName("Lager, pint"), 3);
  add(t11, byName("Sticky toffee pudding"), 2);
  const t11tickets = send(t11, now - 70 * 60_000);
  for (const t of t11tickets) { t.status = "ready"; t.readyAt = now - 50 * 60_000; t.items.forEach((i) => (i.done = true)); }
  t11.billPrintedAt = now - 4 * 60_000;
  orders.push(t11);

  const away = newOrder("takeaway", now - 4 * 60_000, null, 1);
  away.customer.name = "Jordan";
  away.customer.phone = "07700 900123";
  add(away, byName("Fish and chips"), 2);
  add(away, byName("Chips"));
  tickets.push(...send(away, now - 3 * 60_000));
  orders.push(away);

  return {
    settings,
    categories,
    items,
    modifierGroups,
    tables,
    staff,
    orders,
    tickets,
    days: [day],
    currentDayId: day.id,
  };
}
