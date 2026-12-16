"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useAi } from "@/lib/ai";
import { currencyExponent, money, toMajorInput, toMinor } from "@/lib/money";
import { plural, soldOut, uid } from "@/lib/orders";
import { regionByCode, REGIONS } from "@/lib/regions";
import { useMe } from "@/lib/session";
import { usePos } from "@/lib/store";
import { ALLERGENS, COURSES, type Allergen, type Category, type Item, type ModifierGroup, type PayMethod, type RegionCode, type Role, type Settings, type Staff, type Table } from "@/lib/types";
import { approve } from "./Approval";
import Devices from "./Devices";
import GetStarted, { useTodo } from "./GetStarted";
import GuestSetup from "./GuestSetup";
import MenuImport from "./MenuImport";
import { PHONE, typing, useGlide, useMedia } from "./motion";
import { Check, Field, Finder, Group, HoldButton, Menu, Modal, Pick, Seg, Side, Stepper, toast, Toggle, useFmt } from "./ui";

export type Tab = "start" | "business" | "menu" | "tables" | "guests" | "staff" | "devices";

export default function Setup() {
  const todo = useTodo();
  const [tab, setTab] = useState<Tab>(todo ? "start" : "business");
  // A link can lead straight to one part, like /setup?tab=menu.
  const asked = useSearchParams().get("tab");
  useEffect(() => {
    if (asked && ["business", "menu", "tables", "guests", "staff", "devices"].includes(asked)) setTab(asked as Tab);
  }, [asked]);
  const [importing, setImporting] = useState(false);
  const [parts, setParts] = useState(false);
  const phone = useMedia(PHONE);
  const tabs: { id: Tab; label: string }[] = [
    ...(todo || tab === "start" ? [{ id: "start" as const, label: "Get started" }] : []),
    { id: "business", label: "Business and tax" },
    { id: "menu", label: "Menu" },
    { id: "tables", label: "Tables" },
    { id: "guests", label: "Guest ordering" },
    { id: "staff", label: "Staff" },
    { id: "devices", label: "Devices" },
  ];
  const rail = useGlide<HTMLElement>(`${tab}/${tabs.length}`);

  function go(to: Tab, paste = false) {
    setImporting(paste);
    setTab(to);
    setParts(false);
  }

  // On a phone the other parts are behind one button, in the same row as whatever the open part can do.
  const pick = phone ? (
    <Pick label="Parts of Setup" onClick={() => setParts(true)}>
      {tabs.find((t) => t.id === tab)?.label}
    </Pick>
  ) : null;

  return (
    <div className="setup">
      {!phone && (
        <div className="rail">
          <nav className="glide" ref={rail} aria-label="Parts of Setup">
            {tabs.map((t) => (
              <button key={t.id} type="button" className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "true" : undefined} onClick={() => go(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      )}
      {tab === "menu" ? (
        <MenuSetup paste={importing} pick={pick} />
      ) : tab === "tables" ? (
        <TablesSetup pick={pick} />
      ) : tab === "staff" ? (
        <StaffSetup pick={pick} />
      ) : (
        <Part key={tab} bar={pick}>
          {tab === "start" && <GetStarted go={go} />}
          {tab === "business" && <Business />}
          {tab === "guests" && <GuestSetup go={go} />}
          {tab === "devices" && <Devices />}
        </Part>
      )}
      {parts && (
        <Side title="Setup" onClose={() => setParts(false)}>
          {tabs.map((t) => (
            <button key={t.id} type="button" className="side-row" aria-current={tab === t.id ? "true" : undefined} onClick={() => go(t.id)}>
              {t.label}
            </button>
          ))}
        </Side>
      )}
    </div>
  );
}

/** One part of Setup. Its bar stays in view on a phone, and scrolls away with the rest on a larger screen. */
function Part({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  const phone = useMedia(PHONE);
  return (
    <>
      {phone && <div className="setup-top">{bar}</div>}
      <div className="page">
        {!phone && bar && <div className="page-head">{bar}</div>}
        {children}
      </div>
    </>
  );
}

/**
 * A text box that saves when you leave it, so typing does not rewrite settings on every key. It then shows what is
 * kept, which is not always what was typed: a rate that is not a number, say, is left as it was.
 */
function Text(props: { value: string; onSave: (v: string) => void; placeholder?: string; num?: boolean }) {
  const [v, setV] = useState(props.value);
  useEffect(() => setV(props.value), [props.value]);
  return (
    <input
      className={`input${props.num ? " num" : ""}`}
      inputMode={props.num ? "decimal" : undefined}
      value={v}
      placeholder={props.placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v === props.value) return;
        setV(props.value);
        props.onSave(v);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function numOrNull(v: string): number | null {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/* ---------- business and tax ---------- */

const METHODS: { id: PayMethod; label: string }[] = [
  { id: "card", label: "Card" },
  { id: "cash", label: "Cash" },
  { id: "upi", label: "UPI" },
  { id: "other", label: "Other" },
];

function Business() {
  const s = usePos((x) => x.settings);
  const set = usePos((x) => x.updateSettings);
  const applyRegion = usePos((x) => x.applyRegion);
  const region = regionByCode(s.region);
  const exp = currencyExponent(s.currency);
  const roundOptions = exp === 0 ? [0, 10, 100] : [0, 5, 10, 100];
  const ai = useAi();
  const me = useMe()!;

  /** Prices that lose their pence cannot get them back, so however the currency is changed, that is asked about first. */
  const losesPence = (currency: string) => currencyExponent(currency) < exp;
  const agreed = (currency: string, name: string) =>
    approve({ title: `Switch to ${name}?`, detail: `${currency} has no smaller coins, so every price is rounded to a whole number.`, reasons: [], needManager: true, confirm: true, okLabel: "Switch", me });

  /** Choosing a country by mistake would change a page of settings, and each category's tax, so the way back is right there. */
  async function trade(code: RegionCode) {
    const r = regionByCode(code);
    if (!r) return;
    if (losesPence(r.settings.currency)) {
      if (await agreed(r.settings.currency, r.name)) applyRegion(code);
      return;
    }
    const before: Settings = { ...s };
    const rates = usePos.getState().categories.map((c) => ({ ...c }));
    applyRegion(code);
    toast(`${r.name}: ${r.settings.currency}, ${r.settings.taxLabel} ${r.settings.taxRate}%`, {
      label: "Undo",
      run: () => {
        const now = usePos.getState();
        now.updateSettings(before);
        for (const was of rates) {
          const c = now.categories.find((x) => x.id === was.id);
          if (c && (c.taxRate !== was.taxRate || c.takeawayTaxRate !== was.takeawayTaxRate)) now.saveCategory({ ...c, taxRate: was.taxRate, takeawayTaxRate: was.takeawayTaxRate }, c);
        }
      },
    });
  }

  async function spend(typed: string) {
    const c = typed.trim().toUpperCase();
    try {
      new Intl.NumberFormat("en", { style: "currency", currency: c });
    } catch {
      return toast(`${c || "That"} is not a currency code`);
    }
    if (c !== s.currency && (!losesPence(c) || (await agreed(c, c)))) set({ currency: c });
  }

  return (
    <>
      <Group title="Where you trade" note="Sets currency, tax, service charge and tipping to local rules. Change any of it below.">
        <div className="form">
          <Field label="Country">
            <select className="select" value={s.region} onChange={(e) => void trade(e.target.value as RegionCode)}>
              {!region && <option value={s.region}>Somewhere else</option>}
              {REGIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {region && (
          <div className="note">
            {region.notes.map((n) => (
              <div key={n}>{n}</div>
            ))}
          </div>
        )}
      </Group>

      <Group title="Your business" note="Printed at the top and bottom of every bill.">
        <div className="form">
          <Field label="Name">
            <Text value={s.businessName} onSave={(v) => set({ businessName: v.trim() || "Restaurant" })} />
          </Field>
          <Field label={s.taxIdLabel}>
            <Text value={s.taxId} onSave={(v) => set({ taxId: v.trim() })} />
          </Field>
          <Field label="Address" className="full">
            <Text value={s.address} onSave={(v) => set({ address: v.trim() })} />
          </Field>
          <Field label="Receipt message" className="full">
            <Text value={s.receiptFooter} onSave={(v) => set({ receiptFooter: v.trim() })} />
          </Field>
        </div>
      </Group>

      <Group title="Tax">
        <div className="form">
          <Field label="Name on bills">
            <Text value={s.taxLabel} onSave={(v) => set({ taxLabel: v.trim() || "Tax" })} />
          </Field>
          <Field label="Currency" hint="Prices keep their numbers when this changes">
            <Text value={s.currency} onSave={(v) => void spend(v)} />
          </Field>
          <Field label="Rate, eat in (%)">
            <Text num value={String(s.taxRate)} onSave={(v) => set({ taxRate: numOrNull(v) ?? s.taxRate })} />
          </Field>
          <Field label="Rate, takeaway (%)" hint="Leave empty to use the eat-in rate">
            <Text num value={s.takeawayTaxRate == null ? "" : String(s.takeawayTaxRate)} onSave={(v) => set({ takeawayTaxRate: numOrNull(v) })} />
          </Field>
        </div>
        <Toggle on={s.taxInclusive} onChange={(v) => set({ taxInclusive: v })}>
          Menu prices already include tax
        </Toggle>
      </Group>

      <Group title="Service charge and tips">
        <div className="form">
          <Field label="Service charge (%)" hint="0 turns it off">
            <Text num value={String(s.serviceRate)} onSave={(v) => set({ serviceRate: numOrNull(v) ?? 0 })} />
          </Field>
          <Field label="Name on bills">
            <Text value={s.serviceLabel} onSave={(v) => set({ serviceLabel: v.trim() || "Service" })} />
          </Field>
        </div>
        <div className="toggles">
          <Toggle on={s.serviceDefaultOn} onChange={(v) => set({ serviceDefaultOn: v })}>
            Add the service charge to eat-in orders
          </Toggle>
          <Toggle on={s.serviceTaxable} onChange={(v) => set({ serviceTaxable: v })}>
            Charge tax on the service charge
          </Toggle>
          <Toggle on={s.tipsEnabled} onChange={(v) => set({ tipsEnabled: v })}>
            Offer tips when taking payment
          </Toggle>
        </div>
        {s.tipsEnabled && (
          <div className="form">
            <Field label="Tip choices (%)" hint="Separate with commas">
              <Text
                value={s.tipPresets.join(", ")}
                onSave={(v) =>
                  set({
                    tipPresets: v
                      .split(",")
                      .map((x) => numOrNull(x))
                      .filter((x): x is number => x != null && x > 0)
                      .slice(0, 5),
                  })
                }
              />
            </Field>
          </div>
        )}
      </Group>

      <Group title="Ways to pay">
        <div className="toggles">
          {/* UPI is how India pays, and would only be in the way anywhere else. */}
          {METHODS.filter((m) => m.id !== "upi" || s.currency === "INR" || s.paymentMethods.includes("upi")).map((m) => (
            <Toggle
              key={m.id}
              on={s.paymentMethods.includes(m.id)}
              onChange={(v) => {
                const next = v ? [...s.paymentMethods, m.id] : s.paymentMethods.filter((x) => x !== m.id);
                if (next.length) set({ paymentMethods: next });
                else toast("Keep at least one way to pay");
              }}
            >
              {m.label}
            </Toggle>
          ))}
        </div>
        <div className="form">
          {s.paymentMethods.includes("upi") && (
            <Field label="UPI ID" hint="Shows a QR code for the exact amount">
              <Text value={s.upiId} placeholder="restaurant@bank" onSave={(v) => set({ upiId: v.trim() })} />
            </Field>
          )}
          <Field label="Round bills to">
            <select className="select" value={s.roundingUnit} onChange={(e) => set({ roundingUnit: Number(e.target.value) })}>
              {roundOptions.map((u) => (
                <option key={u} value={u}>
                  {u === 0 ? "No rounding" : money(u, s)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Group>

      <Group title="Kitchen and controls">
        <Toggle on={s.coursing} onChange={(v) => set({ coursing: v })} note="Mains wait until a server starts them">
          Cook in courses
        </Toggle>
        <div className="form">
          <Field label="Kitchen stations" className="full" hint="Separate with commas. Each category sends to one.">
            <Text
              value={s.stations.join(", ")}
              onSave={(v) => {
                const list = [
                  ...new Set(
                    v
                      .split(",")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  ),
                ];
                if (list.length) set({ stations: list });
              }}
            />
          </Field>
          <Field label="A ticket is late after (minutes)">
            <Text num value={String(s.prepTargetMin)} onSave={(v) => set({ prepTargetMin: numOrNull(v) ?? s.prepTargetMin })} />
          </Field>
          <Field label="Discounts need a manager over (%)">
            <Text num value={String(s.discountApprovalOver)} onSave={(v) => set({ discountApprovalOver: numOrNull(v) ?? s.discountApprovalOver })} />
          </Field>
        </div>
      </Group>

      <Group title="AI helpers">
        <div className="mute">
          {ai
            ? "On. Quick order reads typed, pasted or spoken orders, and menu import reads any pasted menu. Staff always check the result before it is used."
            : "Off. Quick order and reading messy menus turn on when an AI key is added to the server. Menu import still reads simple lists with prices."}
        </div>
      </Group>
    </>
  );
}

/* ---------- the menu ---------- */

function MenuSetup({ paste, pick }: { paste: boolean; pick: ReactNode }) {
  const categories = usePos((s) => s.categories);
  const items = usePos((s) => s.items);
  const groups = usePos((s) => s.modifierGroups);
  const settings = usePos((s) => s.settings);
  const fmt = useFmt();
  const [q, setQ] = useState("");
  const [editItem, setEditItem] = useState<Item | null>(null);
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [editGroup, setEditGroup] = useState<ModifierGroup | null>(null);
  const [importing, setImporting] = useState(paste);

  const newItem = (categoryId: string): Item => ({ id: uid(), name: "", price: 0, categoryId, available: true, stock: null, allergens: [], modifierGroupIds: [] });
  const term = q.trim().toLowerCase();
  const shown = categories
    .map((c) => ({ c, list: items.filter((i) => i.categoryId === c.id && (!term || i.name.toLowerCase().includes(term))) }))
    .filter((x) => !term || x.list.length > 0);

  /** What is particular about a category: where it is cooked, which course it is, and any tax of its own. */
  const about = (c: Category) =>
    [
      settings.stations.length > 1 && c.station,
      settings.coursing && c.course > 0 && COURSES[c.course].toLowerCase() !== c.name.trim().toLowerCase() && COURSES[c.course],
      (c.taxRate != null || c.takeawayTaxRate != null) &&
        `${settings.taxLabel} ${c.taxRate ?? settings.taxRate}%, ${c.takeawayTaxRate ?? c.taxRate ?? settings.takeawayTaxRate ?? settings.taxRate}% to take away`,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Part
      bar={
        <Finder
          q={q}
          setQ={setQ}
          label="Find a dish"
          short={pick ? "Search" : undefined}
          before={pick}
          after={
            <Menu
              label="Add"
              className="primary"
              items={[
                { label: "Dish", disabled: !categories.length, run: () => setEditItem(newItem(categories[0].id)) },
                { label: "Category", run: () => setEditCat({ id: uid(), name: "", station: settings.stations[0], course: 0, taxRate: null, takeawayTaxRate: null }) },
                { label: "Options", note: "Choices like cooking or milk", run: () => setEditGroup({ id: uid(), name: "", min: 0, max: 1, options: [] }) },
                { label: "A whole menu", note: "Paste the one you have", run: () => setImporting(true) },
              ]}
            />
          }
        />
      }
    >
      {categories.length === 0 && (
        <div className="empty">
          <p>Nothing on the menu yet.</p>
          <button type="button" className="btn primary" onClick={() => setImporting(true)}>
            Paste your menu
          </button>
        </div>
      )}
      {term && shown.length === 0 && <div className="empty">Nothing matches &ldquo;{q.trim()}&rdquo;.</div>}

      {shown.map(({ c, list }) => (
        <section key={c.id} className="cat" aria-label={c.name}>
          <div className="cat-head">
            <div className="cut">
              <h2 className="h2" style={{ display: "inline" }}>
                {c.name}
              </h2>
              <span className="mute small">&ensp;{about(c)}</span>
            </div>
            <div className="row" style={{ gap: 0 }}>
              <button type="button" className="btn ghost sm" aria-label={`Edit ${c.name}`} onClick={() => setEditCat(c)}>
                Edit
              </button>
              <button type="button" className="btn ghost sm" aria-label={`Add a dish to ${c.name}`} onClick={() => setEditItem(newItem(c.id))}>
                Add
              </button>
            </div>
          </div>
          {list.map((i) => {
            const out = soldOut(i);
            const more = [i.allergens.join(", "), i.modifierGroupIds.map((g) => groups.find((x) => x.id === g)?.name).filter(Boolean).join(", ")].filter(Boolean).join(" · ");
            return (
              <div key={i.id} className="dish">
                <button type="button" className={`dish-edit${out ? " out" : ""}`} onClick={() => setEditItem(i)}>
                  <span className="name">{i.name}</span>
                  <span className="num">{money(i.price, fmt)}</span>
                  {more && <span className="mute small">{more}</span>}
                </button>
                <Toggle on={!out} label={`${i.name} on sale`} onChange={() => usePos.getState().toggleAvailable(i.id)}>
                  {out ? "Sold out" : i.stock != null ? `${i.stock} left` : null}
                </Toggle>
              </div>
            );
          })}
          {list.length === 0 && <div className="mute" style={{ padding: "12px 0" }}>No dishes yet.</div>}
        </section>
      ))}

      {!term && groups.length > 0 && (
        <section className="cat" aria-label="Options">
          <div className="cat-head">
            <div className="cut">
              <h2 className="h2" style={{ display: "inline" }}>
                Options
              </h2>
              <span className="mute small">&ensp;What staff choose when adding a dish</span>
            </div>
          </div>
          {groups.map((g) => (
            <button key={g.id} type="button" className="list-row two" onClick={() => setEditGroup(g)}>
              <span>
                {g.name}
                <span className="row-note">{g.options.map((o) => o.name).join(", ")}</span>
              </span>
              <span className="mute small">
                {g.min > 0 ? "Required" : "Optional"}
                {g.max > 1 ? `, up to ${g.max}` : ""}
              </span>
            </button>
          ))}
        </section>
      )}

      {editItem && <ItemEditor item={editItem} onClose={() => setEditItem(null)} />}
      {editCat && <CategoryEditor cat={editCat} onClose={() => setEditCat(null)} />}
      {editGroup && <GroupEditor group={editGroup} onClose={() => setEditGroup(null)} />}
      {importing && <MenuImport onClose={() => setImporting(false)} />}
    </Part>
  );
}

function ItemEditor({ item, onClose }: { item: Item; onClose: () => void }) {
  const categories = usePos((s) => s.categories);
  const groups = usePos((s) => s.modifierGroups);
  const exists = usePos((s) => s.items.some((i) => i.id === item.id));
  const fmt = useFmt();
  const [draft, setDraft] = useState<Item>(item);
  const [price, setPrice] = useState(item.price ? toMajorInput(item.price, fmt.currency) : "");
  const priceMinor = toMinor(price, fmt.currency);
  const [stock, setStock] = useState(item.stock == null ? "" : String(item.stock));
  const stockValue = stock.trim() === "" ? null : /^\d+$/.test(stock.trim()) ? Number(stock.trim()) : NaN;

  function flip<T>(list: T[], x: T): T[] {
    return list.includes(x) ? list.filter((y) => y !== x) : [...list, x];
  }

  return (
    <Modal
      enter
      title={exists ? "Edit dish" : "New dish"}
      onClose={onClose}
      foot={
        <>
          {exists && (
            <HoldButton
              className="btn lg"
              onHold={() => {
                usePos.getState().deleteItem(item.id);
                onClose();
                toast(`${item.name} was deleted`);
              }}
            >
              Hold to delete
            </HoldButton>
          )}
          <button
            type="button"
            className="btn primary lg"
            disabled={!draft.name.trim() || priceMinor == null || priceMinor < 0 || Number.isNaN(stockValue)}
            onClick={() => {
              usePos.getState().saveItem({ ...draft, name: draft.name.trim(), price: priceMinor!, stock: stockValue }, item);
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <div className="form side-price">
        <Field label="Name">
          <input className="input" autoFocus={!exists && typing()} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </Field>
        <Field label="Price">
          <input className="input num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <Field label="Category">
          <select className="select" value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Portions left">
          <input className="input num" inputMode="numeric" placeholder="Any" value={stock} onChange={(e) => setStock(e.target.value)} />
        </Field>
      </div>
      <Field label="Contains" group>
        <div className="choices">
          {ALLERGENS.map((a) => (
            <button key={a} type="button" className={`choice few${draft.allergens.includes(a) ? " on" : ""}`} aria-pressed={draft.allergens.includes(a)} onClick={() => setDraft({ ...draft, allergens: flip<Allergen>(draft.allergens, a) })}>
              {a}
            </button>
          ))}
        </div>
      </Field>
      {groups.length > 0 && (
        <Field label="Options staff choose" group>
          <div className="choices">
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`choice few${draft.modifierGroupIds.includes(g.id) ? " on" : ""}`}
                aria-pressed={draft.modifierGroupIds.includes(g.id)}
                onClick={() => setDraft({ ...draft, modifierGroupIds: flip(draft.modifierGroupIds, g.id) })}
              >
                {g.name}
              </button>
            ))}
          </div>
        </Field>
      )}
      <Check on={draft.available} onChange={(v) => setDraft({ ...draft, available: v })}>
        On sale
      </Check>
    </Modal>
  );
}

function CategoryEditor({ cat, onClose }: { cat: Category; onClose: () => void }) {
  const settings = usePos((s) => s.settings);
  const exists = usePos((s) => s.categories.some((c) => c.id === cat.id));
  const count = usePos((s) => s.items.reduce((n, i) => n + (i.categoryId === cat.id ? 1 : 0), 0));
  const [name, setName] = useState(cat.name);
  const [station, setStation] = useState(cat.station);
  const [course, setCourse] = useState(cat.course);
  const [dine, setDine] = useState(cat.taxRate == null ? "" : String(cat.taxRate));
  const [away, setAway] = useState(cat.takeawayTaxRate == null ? "" : String(cat.takeawayTaxRate));

  return (
    <Modal
      enter
      title={exists ? "Edit category" : "New category"}
      onClose={onClose}
      foot={
        <>
          {exists && (
            <HoldButton
              className="btn lg"
              ms={count ? 1300 : 900}
              onHold={() => {
                usePos.getState().deleteCategory(cat.id);
                onClose();
                toast(`${cat.name} was deleted`);
              }}
            >
              Hold to delete{count ? ` with ${plural(count, "dish", "dishes")}` : ""}
            </HoldButton>
          )}
          <button
            type="button"
            className="btn primary lg"
            disabled={!name.trim()}
            onClick={() => {
              usePos.getState().saveCategory({ id: cat.id, name: name.trim(), station, course, taxRate: numOrNull(dine), takeawayTaxRate: numOrNull(away) }, cat);
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <Field label="Name">
        <input className="input" autoFocus={!exists && typing()} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {settings.stations.length > 1 && (
        <Field label="Sends to" group>
          <Seg block label="Sends to" value={station} onChange={setStation} options={settings.stations.map((s) => ({ value: s, label: s }))} />
        </Field>
      )}
      {settings.coursing && (
        <Field label="Course" group hint="Later courses wait until a server starts them.">
          <Seg<number> block label="Course" value={course} onChange={setCourse} options={COURSES.map((c, i) => ({ value: i, label: c }))} />
        </Field>
      )}
      <div className="form">
        <Field label={`${settings.taxLabel} eat in (%)`}>
          <input className="input num" inputMode="decimal" placeholder={String(settings.taxRate)} value={dine} onChange={(e) => setDine(e.target.value)} />
        </Field>
        <Field label={`${settings.taxLabel} takeaway (%)`} hint={settings.region === "GB" ? "Cold food to take away is often 0%" : undefined}>
          <input className="input num" inputMode="decimal" placeholder={String(numOrNull(dine) ?? settings.takeawayTaxRate ?? settings.taxRate)} value={away} onChange={(e) => setAway(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function GroupEditor({ group, onClose }: { group: ModifierGroup; onClose: () => void }) {
  const fmt = useFmt();
  const exists = usePos((s) => s.modifierGroups.some((g) => g.id === group.id));
  const [name, setName] = useState(group.name);
  const [required, setRequired] = useState(group.min > 0);
  const [max, setMax] = useState(group.max);
  const blank = () => ({ id: uid(), name: "", price: 0, priceText: "" });
  const [options, setOptions] = useState(() => (group.options.length ? group.options.map((o) => ({ ...o, priceText: o.price ? toMajorInput(o.price, fmt.currency) : "" })) : [blank(), blank()]));
  const bad = (o: { name: string; priceText: string }) => !!o.name.trim() && toMinor(o.priceText || "0", fmt.currency) == null;
  const change = (i: number, patch: { name?: string; priceText?: string }) => setOptions(options.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <Modal
      title={exists ? "Edit options" : "New options"}
      onClose={onClose}
      foot={
        <>
          {exists && (
            <HoldButton
              className="btn lg"
              onHold={() => {
                usePos.getState().deleteGroup(group.id);
                onClose();
                toast(`${group.name} was deleted`);
              }}
            >
              Hold to delete
            </HoldButton>
          )}
          <button
            type="button"
            className="btn primary lg"
            disabled={!name.trim() || options.every((o) => !o.name.trim()) || options.some(bad)}
            onClick={() => {
              const clean = options.filter((o) => o.name.trim()).map((o) => ({ id: o.id, name: o.name.trim(), price: toMinor(o.priceText || "0", fmt.currency) ?? 0 }));
              usePos.getState().saveGroup({ id: group.id, name: name.trim(), min: required ? 1 : 0, max: Math.max(max, required ? 1 : 0), options: clean }, group);
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <Field label="Name">
        <input className="input" autoFocus={!exists && typing()} value={name} onChange={(e) => setName(e.target.value)} placeholder="Cooking" />
      </Field>
      <Field label="Choices" group>
        {options.map((o, i) => (
          <div key={o.id} className="row">
            <input className="input grow" aria-label="Choice" value={o.name} placeholder="Choice" onChange={(e) => change(i, { name: e.target.value })} />
            <input className="input num" style={{ width: 92 }} aria-label="Extra price" inputMode="decimal" placeholder="+ price" value={o.priceText} onChange={(e) => change(i, { priceText: e.target.value })} />
            <button type="button" className="btn ghost sm" onClick={() => setOptions(options.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => setOptions([...options, blank()])}>
          Add a choice
        </button>
      </Field>
      <Field label="Pick up to" group>
        <div className="row wrap" style={{ gap: 20 }}>
          <Seg<number> label="Pick up to" value={max} onChange={setMax} options={[1, 2, 3, 5].map((n) => ({ value: n, label: String(n) }))} />
          <Check on={required} onChange={setRequired}>
            One has to be picked
          </Check>
        </div>
      </Field>
    </Modal>
  );
}

/* ---------- tables ---------- */

function TablesSetup({ pick }: { pick: ReactNode }) {
  const tables = usePos((s) => s.tables);
  const [edit, setEdit] = useState<Table | null>(null);

  /** One tap adds the next number that is not in use yet. */
  function add() {
    let n = tables.length + 1;
    while (tables.some((t) => t.name === String(n))) n++;
    usePos.getState().saveTable({ id: uid(), name: String(n), seats: 4 });
  }

  return (
    <Part
      bar={
        <>
          {pick ?? (
            <span className="mute">
              {plural(tables.length, "table")}, {plural(tables.reduce((n, t) => n + t.seats, 0), "seat")}
            </span>
          )}
          <button type="button" className="btn primary" onClick={add}>
            Add table
          </button>
        </>
      }
    >
      <div className="cards">
        {tables.map((t) => (
          <button key={t.id} type="button" className="card" onClick={() => setEdit(t)}>
            <span className="strong">{t.name}</span>
            <span className="mute small">{plural(t.seats, "seat")}</span>
          </button>
        ))}
      </div>
      {edit && <TableEditor table={edit} onClose={() => setEdit(null)} />}
    </Part>
  );
}

function TableEditor({ table, onClose }: { table: Table; onClose: () => void }) {
  const tables = usePos((s) => s.tables);
  const busy = usePos((s) => s.orders.some((o) => o.status === "open" && o.tableId === table.id));
  const [name, setName] = useState(table.name);
  const [seats, setSeats] = useState(table.seats);

  function save() {
    const n = name.trim();
    if (tables.some((t) => t.id !== table.id && t.name.toLowerCase() === n.toLowerCase())) return toast(`There is already a table ${n}`);
    usePos.getState().saveTable({ ...table, name: n, seats }, table);
    onClose();
  }

  return (
    <Modal
      enter
      title={`Table ${table.name}`}
      sub={busy ? "In use now, so it cannot be deleted" : undefined}
      onClose={onClose}
      foot={
        <>
          <HoldButton
            className="btn lg"
            disabled={busy}
            onHold={() => {
              usePos.getState().deleteTable(table.id);
              onClose();
              toast(`Table ${table.name} was deleted`);
            }}
          >
            Hold to delete
          </HoldButton>
          <button type="button" className="btn primary lg" disabled={!name.trim()} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <Field label="Name">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Seats" group>
        <Stepper tall value={seats} min={1} max={99} onChange={setSeats} />
      </Field>
    </Modal>
  );
}

/* ---------- staff ---------- */

const ROLES: Record<Role, string> = { manager: "Manager", server: "Server", kitchen: "Kitchen" };

function StaffSetup({ pick }: { pick: ReactNode }) {
  const staff = usePos((s) => s.staff);
  const fmt = useFmt();
  const [edit, setEdit] = useState<Staff | null>(null);

  function add() {
    let pin = "";
    do pin = String(Math.floor(1000 + Math.random() * 9000));
    while (staff.some((s) => s.pin === pin));
    setEdit({ id: uid(), name: "", pin, role: "server", rate: 0 });
  }

  return (
    <Part
      bar={
        <>
          {pick ?? <span className="mute">{plural(staff.length, "person", "people")}</span>}
          <button type="button" className="btn primary" onClick={add}>
            Add person
          </button>
        </>
      }
    >
      <div className="list">
        {staff.map((s) => (
          <button key={s.id} type="button" className="list-row two" onClick={() => setEdit(s)}>
            <span className="strong">{s.name}</span>
            <span className="mute">
              {ROLES[s.role]}
              {s.rate ? (
                <span className="num">
                  {" "}
                  · {money(s.rate, fmt)}/h
                </span>
              ) : null}
            </span>
          </button>
        ))}
      </div>
      <p className="mute small">Everyone signs in, and clocks in and out, with their own PIN.</p>
      {edit && <StaffEditor person={edit} onClose={() => setEdit(null)} />}
    </Part>
  );
}

function StaffEditor({ person, onClose }: { person: Staff; onClose: () => void }) {
  const staff = usePos((s) => s.staff);
  const fmt = useFmt();
  const exists = staff.some((s) => s.id === person.id);
  const last = person.role === "manager" && staff.filter((s) => s.role === "manager").length === 1 && exists;
  const [name, setName] = useState(person.name);
  const [role, setRole] = useState<Role>(person.role);
  const [pin, setPin] = useState(person.pin);
  const [pay, setPay] = useState(person.rate ? toMajorInput(person.rate, fmt.currency) : "");

  function save() {
    if (last && role !== "manager") return toast("Keep at least one manager");
    if (!/^\d{4}$/.test(pin)) return toast("A PIN is 4 digits");
    if (staff.some((x) => x.pin === pin && x.id !== person.id)) return toast("Someone already has that PIN");
    const rate = pay.trim() ? toMinor(pay, fmt.currency) : 0;
    if (rate == null || rate < 0) return toast("Enter pay as an amount, like 12.50");
    usePos.getState().saveStaff({ ...person, name: name.trim(), role, pin, rate }, exists ? person : undefined);
    if (!exists) toast(`${name.trim()} signs in with ${pin}`);
    onClose();
  }

  return (
    <Modal
      enter
      title={exists ? person.name : "New person"}
      onClose={onClose}
      foot={
        <>
          {exists && (
            <HoldButton
              className="btn lg"
              disabled={last}
              title={last ? "Keep at least one manager" : undefined}
              onHold={() => {
                usePos.getState().deleteStaff(person.id);
                onClose();
                toast(`${person.name} was removed`);
              }}
            >
              Hold to remove
            </HoldButton>
          )}
          <button type="button" className="btn primary lg" disabled={!name.trim()} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <Field label="Name">
        <input className="input" autoFocus={!exists && typing()} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="What they do" group>
        <Seg<Role> block label="What they do" value={role} onChange={setRole} options={(["manager", "server", "kitchen"] as Role[]).map((r) => ({ value: r, label: ROLES[r] }))} />
      </Field>
      <div className="form">
        <Field label="PIN">
          <input className="input num" inputMode="numeric" maxLength={4} autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field label="Pay per hour" hint="Only for the staff cost in Reports">
          <input className="input num" inputMode="decimal" placeholder="Not set" value={pay} onChange={(e) => setPay(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
