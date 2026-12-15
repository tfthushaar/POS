"use client";

import { useEffect, useState } from "react";
import { useAi } from "@/lib/ai";
import { useDevice } from "@/lib/device";
import { currencyExponent, money, toMajorInput, toMinor } from "@/lib/money";
import { plural, soldOut, uid } from "@/lib/orders";
import { regionByCode, REGIONS } from "@/lib/regions";
import { useMe } from "@/lib/session";
import { usePos } from "@/lib/store";
import { ALLERGENS, COURSES, type Allergen, type Category, type Item, type ModifierGroup, type PayMethod, type Role, type Settings } from "@/lib/types";
import { approve } from "./Approval";
import MenuImport from "./MenuImport";
import { Check, Field, Modal, Seg, toast, useFmt } from "./ui";

type Tab = "business" | "menu" | "tables" | "staff" | "device";

export default function Setup() {
  const [tab, setTab] = useState<Tab>("business");
  const tabs: { id: Tab; label: string }[] = [
    { id: "business", label: "Business and tax" },
    { id: "menu", label: "Menu" },
    { id: "tables", label: "Tables" },
    { id: "staff", label: "Staff" },
    { id: "device", label: "This device" },
  ];
  return (
    <div className="setup">
      <nav className="subnav">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="page">
        {tab === "business" && <Business />}
        {tab === "menu" && <Menu />}
        {tab === "tables" && <TablesSetup />}
        {tab === "staff" && <StaffSetup />}
        {tab === "device" && <DeviceSetup />}
      </div>
    </div>
  );
}

/** A text box that saves when you leave it, so typing does not rewrite settings on every key. */
function Text(props: { value: string; onSave: (v: string) => void; placeholder?: string; num?: boolean; width?: number }) {
  const [v, setV] = useState(props.value);
  useEffect(() => setV(props.value), [props.value]);
  return (
    <input
      className={`input${props.num ? " num" : ""}`}
      inputMode={props.num ? "decimal" : undefined}
      value={v}
      placeholder={props.placeholder}
      style={props.width ? { width: props.width } : undefined}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== props.value && props.onSave(v)}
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

function Business() {
  const s = usePos((x) => x.settings);
  const update = usePos((x) => x.updateSettings);
  const applyRegion = usePos((x) => x.applyRegion);
  const region = regionByCode(s.region);
  const set = (patch: Partial<Settings>) => update(patch);
  const exp = currencyExponent(s.currency);
  const roundOptions = exp === 0 ? [0, 10, 100] : [0, 5, 10, 100];
  const ai = useAi();

  return (
    <>
      <div className="group">
        <div className="col" style={{ gap: 2 }}>
          <h2 className="h2">Where you trade</h2>
          <span className="mute small">Sets currency, tax, service charge and tipping to local rules. You can change any of it below.</span>
        </div>
        <div className="regions">
          {REGIONS.map((r) => (
            <button
              key={r.code}
              className={`region${s.region === r.code ? " on" : ""}`}
              onClick={() => {
                applyRegion(r.code);
                toast(`${r.name}: ${r.settings.currency}, ${r.settings.taxLabel} ${r.settings.taxRate}%`);
              }}
            >
              <div className="strong">{r.name}</div>
              <div className="mute small">
                {r.settings.currency} · {r.settings.taxLabel} {r.settings.taxRate}%{r.settings.taxInclusive ? " incl." : " added"}
              </div>
            </button>
          ))}
        </div>
        {region && (
          <div className="note">
            {region.notes.map((n) => (
              <div key={n}>{n}</div>
            ))}
          </div>
        )}
      </div>

      <div className="group">
        <h2 className="h2">Business</h2>
        <div className="form">
          <Field label="Name">
            <Text value={s.businessName} onSave={(v) => update({ businessName: v.trim() || "Restaurant" })} />
          </Field>
          <Field label={s.taxIdLabel}>
            <Text value={s.taxId} onSave={(v) => update({ taxId: v.trim() })} />
          </Field>
          <Field label="Address" className="full">
            <Text value={s.address} onSave={(v) => update({ address: v.trim() })} />
          </Field>
          <Field label="Receipt message" className="full">
            <Text value={s.receiptFooter} onSave={(v) => update({ receiptFooter: v.trim() })} />
          </Field>
        </div>
      </div>

      <div className="group">
        <h2 className="h2">Tax</h2>
        <div className="form">
          <Field label="Name on bills">
            <Text value={s.taxLabel} onSave={(v) => set({ taxLabel: v.trim() || "Tax" })} />
          </Field>
          <Field label="Rate, eat in (%)">
            <Text num value={String(s.taxRate)} onSave={(v) => set({ taxRate: numOrNull(v) ?? s.taxRate })} />
          </Field>
          <Field label="Rate, takeaway (%)" hint="Leave empty to use the eat-in rate">
            <Text num value={s.takeawayTaxRate == null ? "" : String(s.takeawayTaxRate)} onSave={(v) => set({ takeawayTaxRate: numOrNull(v) })} />
          </Field>
          <Field label="Currency" hint="Prices keep their numbers when this changes">
            <Text value={s.currency} onSave={(v) => {
              const c = v.trim().toUpperCase();
              try {
                new Intl.NumberFormat("en", { style: "currency", currency: c });
                set({ currency: c });
              } catch {
                toast(`${c} is not a currency code`);
              }
            }} />
          </Field>
          <div className="full">
            <Check on={s.taxInclusive} onChange={(v) => set({ taxInclusive: v })}>
              Menu prices already include tax
            </Check>
          </div>
        </div>
      </div>

      <div className="group">
        <h2 className="h2">Service charge and tips</h2>
        <div className="form">
          <Field label="Service charge (%)" hint="0 turns it off">
            <Text num value={String(s.serviceRate)} onSave={(v) => set({ serviceRate: numOrNull(v) ?? 0 })} />
          </Field>
          <Field label="Name on bills">
            <Text value={s.serviceLabel} onSave={(v) => set({ serviceLabel: v.trim() || "Service" })} />
          </Field>
          <Field label="Tip choices (%)" hint="Separate with commas">
            <Text value={s.tipPresets.join(", ")} onSave={(v) => set({ tipPresets: v.split(",").map((x) => numOrNull(x)).filter((x): x is number => x != null && x > 0).slice(0, 5) })} />
          </Field>
          <div className="full col">
            <Check on={s.serviceDefaultOn} onChange={(v) => set({ serviceDefaultOn: v })}>
              Add the service charge to eat-in orders automatically
            </Check>
            <Check on={s.serviceTaxable} onChange={(v) => set({ serviceTaxable: v })}>
              Charge tax on the service charge
            </Check>
            <Check on={s.tipsEnabled} onChange={(v) => set({ tipsEnabled: v })}>
              Offer tips when taking payment
            </Check>
          </div>
        </div>
      </div>

      <div className="group">
        <h2 className="h2">Payments</h2>
        <div className="row wrap" style={{ gap: 20 }}>
          {(["card", "cash", "upi", "other"] as PayMethod[]).map((m) => (
            <Check
              key={m}
              on={s.paymentMethods.includes(m)}
              onChange={(v) => {
                const next = v ? [...s.paymentMethods, m] : s.paymentMethods.filter((x) => x !== m);
                if (next.length) set({ paymentMethods: next });
              }}
            >
              {{ card: "Card", cash: "Cash", upi: "UPI", other: "Other" }[m]}
            </Check>
          ))}
        </div>
        <div className="form">
          {s.paymentMethods.includes("upi") && (
            <Field label="UPI ID" hint="Shows a QR code for the exact amount">
              <Text value={s.upiId} placeholder="restaurant@bank" onSave={(v) => update({ upiId: v.trim() })} />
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
      </div>

      <div className="group">
        <h2 className="h2">Kitchen and controls</h2>
        <div className="form">
          <Field label="Kitchen stations" hint="Separate with commas. Each category sends to one.">
            <Text value={s.stations.join(", ")} onSave={(v) => {
              const list = [...new Set(v.split(",").map((x) => x.trim()).filter(Boolean))];
              if (list.length) update({ stations: list });
            }} />
          </Field>
          <Check on={s.coursing} onChange={(v) => update({ coursing: v })}>
            Hold later courses until staff start them
          </Check>
          <Field label="Ticket is late after (minutes)">
            <Text num value={String(s.prepTargetMin)} onSave={(v) => update({ prepTargetMin: numOrNull(v) ?? s.prepTargetMin })} />
          </Field>
          <Field label="Discounts over this need a manager (%)">
            <Text num value={String(s.discountApprovalOver)} onSave={(v) => update({ discountApprovalOver: numOrNull(v) ?? s.discountApprovalOver })} />
          </Field>
        </div>
      </div>

      <div className="group">
        <h2 className="h2">AI helpers</h2>
        <span className="mute small">
          {ai
            ? "On. Quick order on the Order screen reads typed, pasted or spoken orders, and menu import reads any pasted menu. Staff always check the result before it is used."
            : "Off. Quick order and reading messy menus turn on when an AI key is added to the server. Menu import still reads simple lists with prices."}
        </span>
      </div>
    </>
  );
}

function Menu() {
  const categories = usePos((s) => s.categories);
  const items = usePos((s) => s.items);
  const groups = usePos((s) => s.modifierGroups);
  const fmt = useFmt();
  const act = usePos.getState();
  const [editItem, setEditItem] = useState<Item | null>(null);
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [editGroup, setEditGroup] = useState<ModifierGroup | null>(null);
  const [importing, setImporting] = useState(false);

  function newItem(categoryId: string): Item {
    return { id: uid(), name: "", price: 0, categoryId, available: true, stock: null, allergens: [], modifierGroupIds: [] };
  }

  return (
    <>
      <div className="page-head">
        <h1 className="h1">Menu</h1>
        <div className="row wrap">
          <button className="btn" onClick={() => setImporting(true)}>
            Import a menu
          </button>
          <button className="btn" onClick={() => setEditCat({ id: uid(), name: "", station: act.settings.stations[0], course: 0, taxRate: null, takeawayTaxRate: null })}>
            Add category
          </button>
          <button className="btn primary" disabled={!categories.length} onClick={() => setEditItem(newItem(categories[0].id))}>
            Add item
          </button>
        </div>
      </div>

      {categories.map((c) => {
        const list = items.filter((i) => i.categoryId === c.id);
        return (
          <div key={c.id} className="group" style={{ gap: 4 }}>
            <div className="between">
              <div className="row">
                <h2 className="h2">{c.name}</h2>
                <span className="tag">{c.station}</span>
                {act.settings.coursing && c.course > 0 && COURSES[c.course].toLowerCase() !== c.name.trim().toLowerCase() && <span className="tag">{COURSES[c.course]}</span>}
                {(c.taxRate != null || c.takeawayTaxRate != null) && (
                  <span className="tag">
                    {act.settings.taxLabel} {c.taxRate ?? act.settings.taxRate}% / {c.takeawayTaxRate ?? c.taxRate ?? act.settings.takeawayTaxRate ?? act.settings.taxRate}% away
                  </span>
                )}
              </div>
              <div className="row">
                <button className="btn ghost sm" onClick={() => setEditCat(c)}>Edit</button>
                <button className="btn ghost sm" onClick={() => setEditItem(newItem(c.id))}>Add item</button>
              </div>
            </div>
            <table className="data">
              <tbody>
                {list.map((i) => (
                  <tr key={i.id}>
                    <td style={{ width: "34%" }} className={soldOut(i) ? "faint" : ""}>{i.name}</td>
                    <td className="num right" style={{ width: 90 }}>{money(i.price, fmt)}</td>
                    <td className="mute small">{i.allergens.join(", ")}</td>
                    <td className="mute small">{i.modifierGroupIds.map((g) => groups.find((x) => x.id === g)?.name).filter(Boolean).join(", ")}</td>
                    <td style={{ width: 120 }}>
                      <Check on={!soldOut(i)} onChange={() => act.toggleAvailable(i.id)}>
                        {soldOut(i) ? "Sold out" : i.stock != null ? `${i.stock} left` : "On sale"}
                      </Check>
                    </td>
                    <td style={{ width: 60 }} className="right">
                      <button className="btn ghost sm" onClick={() => setEditItem(i)}>Edit</button>
                    </td>
                  </tr>
                ))}
                {list.length === 0 && (
                  <tr>
                    <td className="faint" colSpan={6}>No items yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      })}

      <div className="group" style={{ gap: 8 }}>
        <div className="between">
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h2">Options</h2>
            <span className="mute small">Choices staff pick when adding an item, like cooking or milk.</span>
          </div>
          <button className="btn sm" onClick={() => setEditGroup({ id: uid(), name: "", min: 0, max: 1, options: [] })}>
            Add options
          </button>
        </div>
        <table className="data">
          <tbody>
            {groups.map((g) => (
              <tr key={g.id}>
                <td style={{ width: "30%" }}>{g.name}</td>
                <td className="mute small">{g.options.map((o) => o.name).join(", ")}</td>
                <td className="mute small" style={{ width: 140 }}>{g.min > 0 ? "Required" : "Optional"}{g.max > 1 ? `, up to ${g.max}` : ""}</td>
                <td className="right" style={{ width: 60 }}>
                  <button className="btn ghost sm" onClick={() => setEditGroup(g)}>Edit</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editItem && <ItemEditor item={editItem} onClose={() => setEditItem(null)} />}
      {editCat && <CategoryEditor cat={editCat} onClose={() => setEditCat(null)} />}
      {editGroup && <GroupEditor group={editGroup} onClose={() => setEditGroup(null)} />}
      {importing && <MenuImport onClose={() => setImporting(false)} />}
    </>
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

  function toggleAllergen(a: Allergen) {
    setDraft({ ...draft, allergens: draft.allergens.includes(a) ? draft.allergens.filter((x) => x !== a) : [...draft.allergens, a] });
  }

  return (
    <Modal title={exists ? "Edit item" : "New item"} onClose={onClose}>
      <div className="form" style={{ gridTemplateColumns: "2fr 1fr" }}>
        <Field label="Name">
          <input className="input" autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </Field>
        <Field label="Price">
          <input className="input num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <Field label="Category">
          <select className="select" value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Portions left" hint="Empty if you do not count it">
          <input className="input num" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} />
        </Field>
      </div>
      <div className="col">
        <span className="label">Contains</span>
        <div className="choices">
          {ALLERGENS.map((a) => (
            <button key={a} type="button" className={`choice${draft.allergens.includes(a) ? " on" : ""}`} style={{ minHeight: 32, padding: "4px 10px", fontSize: 13 }} onClick={() => toggleAllergen(a)}>
              {a}
            </button>
          ))}
        </div>
      </div>
      {groups.length > 0 && (
        <div className="col">
          <span className="label">Options</span>
          <div className="row wrap" style={{ gap: 16 }}>
            {groups.map((g) => (
              <Check
                key={g.id}
                on={draft.modifierGroupIds.includes(g.id)}
                onChange={(v) => setDraft({ ...draft, modifierGroupIds: v ? [...draft.modifierGroupIds, g.id] : draft.modifierGroupIds.filter((x) => x !== g.id) })}
              >
                {g.name}
              </Check>
            ))}
          </div>
        </div>
      )}
      <Check on={draft.available} onChange={(v) => setDraft({ ...draft, available: v })}>
        On sale
      </Check>
      <div className="row">
        {exists && (
          <button
            className="btn"
            onClick={() => {
              usePos.getState().deleteItem(item.id);
              onClose();
            }}
          >
            Delete
          </button>
        )}
        <button
          className="btn primary lg grow"
          disabled={!draft.name.trim() || priceMinor == null || priceMinor < 0 || Number.isNaN(stockValue)}
          onClick={() => {
            usePos.getState().saveItem({ ...draft, name: draft.name.trim(), price: priceMinor!, stock: stockValue });
            onClose();
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

function CategoryEditor({ cat, onClose }: { cat: Category; onClose: () => void }) {
  const stations = usePos((s) => s.settings.stations);
  const settings = usePos((s) => s.settings);
  const exists = usePos((s) => s.categories.some((c) => c.id === cat.id));
  const count = usePos((s) => s.items.filter((i) => i.categoryId === cat.id).length);
  const me = useMe()!;
  const [name, setName] = useState(cat.name);
  const [station, setStation] = useState(cat.station);
  const [course, setCourse] = useState(cat.course);
  const [dine, setDine] = useState(cat.taxRate == null ? "" : String(cat.taxRate));
  const [away, setAway] = useState(cat.takeawayTaxRate == null ? "" : String(cat.takeawayTaxRate));

  return (
    <Modal title={exists ? "Edit category" : "New category"} onClose={onClose}>
      <Field label="Name">
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Sends to">
        <Seg block value={station} onChange={setStation} options={stations.map((s) => ({ value: s, label: s }))} />
      </Field>
      <Field label="Course" hint={settings.coursing ? "Later courses wait until staff start them." : "Used when coursing is on in Business and tax."}>
        <Seg<number> block value={course} onChange={setCourse} options={COURSES.map((c, i) => ({ value: i, label: c }))} />
      </Field>
      <div className="form" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label={`${settings.taxLabel} eat in (%)`} hint={`Empty uses ${settings.taxRate}%`}>
          <input className="input num" inputMode="decimal" value={dine} onChange={(e) => setDine(e.target.value)} />
        </Field>
        <Field label={`${settings.taxLabel} takeaway (%)`} hint={settings.region === "GB" ? "Cold takeaway food is often 0%" : "Empty uses the default"}>
          <input className="input num" inputMode="decimal" value={away} onChange={(e) => setAway(e.target.value)} />
        </Field>
      </div>
      <div className="row">
        {exists && (
          <button
            className="btn"
            onClick={async () => {
              if (count > 0) {
                const ok = await approve({ title: `Delete ${cat.name}?`, detail: `Its ${plural(count, "item")} ${count === 1 ? "is" : "are"} deleted too.`, reasons: [], needManager: false, confirm: true, okLabel: "Delete", me });
                if (!ok) return;
              }
              usePos.getState().deleteCategory(cat.id);
              onClose();
            }}
          >
            Delete
          </button>
        )}
        <button
          className="btn primary lg grow"
          disabled={!name.trim()}
          onClick={() => {
            usePos.getState().saveCategory({ id: cat.id, name: name.trim(), station, course, taxRate: numOrNull(dine), takeawayTaxRate: numOrNull(away) });
            onClose();
          }}
        >
          Save
        </button>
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
  const [options, setOptions] = useState(group.options.map((o) => ({ ...o, priceText: o.price ? toMajorInput(o.price, fmt.currency) : "" })));

  return (
    <Modal title={exists ? "Edit options" : "New options"} onClose={onClose}>
      <Field label="Name">
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cooking" />
      </Field>
      <div className="row wrap" style={{ gap: 20 }}>
        <Check on={required} onChange={setRequired}>Required</Check>
        <div className="row">
          <span className="mute small">Pick up to</span>
          <Seg<number> value={max} onChange={setMax} options={[1, 2, 3, 5].map((n) => ({ value: n, label: String(n) }))} />
        </div>
      </div>
      <div className="col">
        {options.map((o, i) => (
          <div key={o.id} className="row">
            <input className="input grow" value={o.name} placeholder="Choice" onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <input className="input num" style={{ width: 100 }} inputMode="decimal" placeholder="+ price" value={o.priceText} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, priceText: e.target.value } : x)))} />
            <button className="btn ghost sm" onClick={() => setOptions(options.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => setOptions([...options, { id: uid(), name: "", price: 0, priceText: "" }])}>
          Add a choice
        </button>
      </div>
      <div className="row">
        {exists && (
          <button className="btn" onClick={() => { usePos.getState().deleteGroup(group.id); onClose(); }}>
            Delete
          </button>
        )}
        <button
          className="btn primary lg grow"
          disabled={!name.trim() || options.filter((o) => o.name.trim()).length === 0}
          onClick={() => {
            const clean = options
              .filter((o) => o.name.trim())
              .map((o) => ({ id: o.id, name: o.name.trim(), price: toMinor(o.priceText || "0", fmt.currency) ?? 0 }));
            usePos.getState().saveGroup({ id: group.id, name: name.trim(), min: required ? 1 : 0, max: Math.max(max, required ? 1 : 0), options: clean });
            onClose();
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

function TablesSetup() {
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const act = usePos.getState();
  return (
    <>
      <div className="page-head">
        <h1 className="h1">Tables</h1>
        <button className="btn primary" onClick={() => act.saveTable({ id: uid(), name: String(tables.length + 1), seats: 4 })}>
          Add table
        </button>
      </div>
      <table className="data" style={{ maxWidth: 560 }}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Seats</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tables.map((t) => {
            const busy = orders.some((o) => o.status === "open" && o.tableId === t.id);
            return (
              <tr key={t.id}>
                <td><Text value={t.name} onSave={(v) => v.trim() && act.saveTable({ ...t, name: v.trim() })} /></td>
                <td style={{ width: 120 }}><Text num value={String(t.seats)} onSave={(v) => act.saveTable({ ...t, seats: Math.max(1, Math.round(Number(v)) || t.seats) })} /></td>
                <td className="right" style={{ width: 100 }}>
                  <button className="btn ghost sm" disabled={busy} title={busy ? "Seated now" : undefined} onClick={() => act.deleteTable(t.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function StaffSetup() {
  const staff = usePos((s) => s.staff);
  const fmt = useFmt();
  const act = usePos.getState();
  const managers = staff.filter((s) => s.role === "manager").length;
  return (
    <>
      <div className="page-head">
        <h1 className="h1">Staff</h1>
        <button
          className="btn primary"
          onClick={() => {
            let pin = "";
            do pin = String(Math.floor(1000 + Math.random() * 9000));
            while (staff.some((s) => s.pin === pin));
            act.saveStaff({ id: uid(), name: "New", pin, role: "server", rate: 0 });
          }}
        >
          Add person
        </button>
      </div>
      <div className="scroll-x">
      <table className="data" style={{ maxWidth: 860 }}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Role</th>
            <th>PIN</th>
            <th className="right">Pay per hour</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {staff.map((s) => (
            <tr key={s.id}>
              <td><Text value={s.name} onSave={(v) => v.trim() && act.saveStaff({ ...s, name: v.trim() })} /></td>
              <td style={{ width: 280 }}>
                <Seg<Role>
                  value={s.role}
                  onChange={(role) => {
                    if (s.role === "manager" && managers === 1 && role !== "manager") return toast("Keep at least one manager");
                    act.saveStaff({ ...s, role });
                  }}
                  options={[{ value: "manager", label: "Manager" }, { value: "server", label: "Server" }, { value: "kitchen", label: "Kitchen" }]}
                />
              </td>
              <td style={{ width: 110 }}>
                <Text
                  num
                  value={s.pin}
                  onSave={(v) => {
                    const pin = v.trim();
                    if (!/^\d{4}$/.test(pin)) return toast("A PIN is 4 digits");
                    if (staff.some((x) => x.pin === pin && x.id !== s.id)) return toast("Someone already has that PIN");
                    act.saveStaff({ ...s, pin });
                  }}
                />
              </td>
              <td style={{ width: 130 }}>
                <Text
                  num
                  value={s.rate ? toMajorInput(s.rate, fmt.currency) : ""}
                  placeholder="Not set"
                  onSave={(v) => {
                    const rate = v.trim() ? toMinor(v, fmt.currency) : 0;
                    if (rate == null || rate < 0) return toast("Enter an amount, like 12.50");
                    act.saveStaff({ ...s, rate });
                  }}
                />
              </td>
              <td className="right" style={{ width: 90 }}>
                <button className="btn ghost sm" disabled={s.role === "manager" && managers === 1} onClick={() => act.deleteStaff(s.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <span className="mute small">Staff clock in and out from the lock screen. Pay per hour is only used for the staff cost in Reports.</span>
    </>
  );
}

function DeviceSetup() {
  const theme = useDevice((s) => s.theme);
  const setTheme = useDevice((s) => s.setTheme);
  const autoLock = useDevice((s) => s.autoLockMin);
  const setAutoLock = useDevice((s) => s.setAutoLock);
  const me = useMe()!;

  function exportData() {
    const s = usePos.getState();
    const data = JSON.stringify(
      { settings: s.settings, categories: s.categories, items: s.items, modifierGroups: s.modifierGroups, tables: s.tables, staff: s.staff, orders: s.orders, days: s.days, shifts: s.shifts, guests: s.guests, bookings: s.bookings },
      null,
      2,
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    a.download = `pos-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <>
      <div className="group">
        <h2 className="h2">Screen</h2>
        <Seg value={theme} onChange={setTheme} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        <span className="mute small">Dark suits a kitchen screen. This only changes this device.</span>
        <div>
          <a className="btn" href="/kitchen" target="_blank" rel="noreferrer">
            Open the kitchen screen in a new window
          </a>
        </div>
        <span className="mute small">Windows on this device stay in step. Syncing separate devices needs the server version.</span>
      </div>
      <div className="group">
        <h2 className="h2">Lock when idle</h2>
        <Seg<number>
          value={autoLock}
          onChange={setAutoLock}
          options={[{ value: 0, label: "Never" }, ...[1, 2, 5, 10].map((n) => ({ value: n, label: `${n} min` }))]}
        />
        <span className="mute small">On a shared till, the next person signs in with their own PIN. The kitchen screen never locks.</span>
      </div>
      <div className="group">
        <h2 className="h2">Data</h2>
        <span className="mute small">Everything is stored in this browser, so the till keeps working without internet.</span>
        <div className="row wrap">
          <button className="btn" onClick={exportData}>
            Export all data
          </button>
          <button
            className="btn"
            onClick={async () => {
              const ok = await approve({ title: "Reset to the demo restaurant?", detail: "Every order, menu change and setting on this device is replaced.", reasons: [], needManager: true, confirm: true, okLabel: "Reset", me });
              if (!ok) return;
              usePos.getState().resetDemo();
              toast("Demo data restored");
            }}
          >
            Reset demo data
          </button>
        </div>
      </div>
    </>
  );
}
