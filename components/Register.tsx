"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { money, toMajorInput, toMinor } from "@/lib/money";
import { allergensIn, elapsedMin, orderLabel, TYPE_LABEL } from "@/lib/orders";
import { useMe, useNow, useSession } from "@/lib/session";
import { useCurrentDay, usePos } from "@/lib/store";
import { computeTotals, lineGross } from "@/lib/totals";
import { ALLERGENS, type Item, type Order, type OrderType, type Staff } from "@/lib/types";
import { approve } from "./Approval";
import ItemOptions from "./ItemOptions";
import OpenDay from "./OpenDay";
import PayModal from "./PayModal";
import { printNode, Receipt } from "./Print";
import QuickOrder from "./QuickOrder";
import { Field, Modal, Seg, toast, useFmt, useMoney } from "./ui";

type ModalState =
  | null
  | { kind: "options"; item: Item; lineId?: string }
  | { kind: "table" }
  | { kind: "details" }
  | { kind: "pay"; orderId: string }
  | { kind: "discount" }
  | { kind: "open" };

const VOID_REASONS = ["Guest changed mind", "Wrong item", "Kitchen error", "Other"];
const COMP_REASONS = ["Quality issue", "Long wait", "Goodwill", "Staff meal", "Other"];

export default function Register() {
  const me = useMe();
  const day = useCurrentDay();
  if (!me) return null;
  if (!day) return <OpenDay />;
  return <Till me={me} />;
}

function Till({ me }: { me: Staff }) {
  const categories = usePos((s) => s.categories);
  const items = usePos((s) => s.items);
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const groups = usePos((s) => s.modifierGroups);
  const fmt = useFmt();
  const act = usePos.getState();
  const orderId = useSession((s) => s.orderId);
  const setOrder = useSession((s) => s.setOrder);
  const order = orders.find((o) => o.id === orderId && o.status === "open") ?? null;

  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<{ type: OrderType; tableId: string | null; guests: number }>({
    type: "dine-in",
    tableId: null,
    guests: 2,
  });
  const [sel, setSel] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [folded, setFolded] = useState(true);
  const search = useRef<HTMLInputElement>(null);

  // Leaving the till with an empty order should not leave a ghost order behind.
  const current = useRef<string | null>(null);
  current.current = order?.id ?? null;
  useEffect(() => () => {
    if (current.current) usePos.getState().discardIfEmpty(current.current);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key === "/" && el?.tagName !== "INPUT" && el?.tagName !== "TEXTAREA") {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const allergyHits = useMemo(() => allergensIn(order?.allergy ?? ""), [order?.allergy]);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (term) return items.filter((i) => i.name.toLowerCase().includes(term));
    return cat === "all" ? items : items.filter((i) => i.categoryId === cat);
  }, [items, cat, q]);

  function ensureOrder(): string | null {
    if (order) return order.id;
    const id = act.createOrder(draft, me.id);
    if (id) setOrder(id);
    return id;
  }

  async function tapItem(item: Item) {
    if (!item.available) {
      toast(`${item.name} is sold out`);
      return;
    }
    const hits = item.allergens.filter((a) => allergyHits.includes(a));
    if (hits.length && order) {
      const ok = await approve({
        title: `${item.name} contains ${hits.join(", ")}`,
        detail: `Allergy on this order: ${order.allergy}`,
        reasons: [],
        needManager: false,
        confirm: true,
        okLabel: "Add anyway",
        me,
      });
      if (!ok) return;
    }
    if (item.modifierGroupIds.some((g) => groups.some((x) => x.id === g))) {
      setModal({ kind: "options", item });
      return;
    }
    const id = ensureOrder();
    if (id) act.addLines(id, [{ itemId: item.id, optionIds: [], note: "", qty: 1 }]);
  }

  function newOrder() {
    if (order) act.discardIfEmpty(order.id);
    setOrder(null);
    setSel(null);
    setDraft({ type: draft.type, tableId: null, guests: 2 });
  }

  function switchTo(id: string) {
    if (order && order.id !== id) act.discardIfEmpty(order.id);
    setOrder(id);
    setSel(null);
    setModal(null);
  }

  function setType(type: OrderType) {
    if (order) act.patchOrder(order.id, { type });
    else setDraft({ ...draft, type, tableId: type === "dine-in" ? draft.tableId : null });
  }

  const openOthers = orders.filter((o) => o.status === "open" && o.lines.length > 0 && o.id !== order?.id);
  const type = order?.type ?? draft.type;
  const tableId = order ? order.tableId : draft.tableId;
  const guests = order ? order.guests : draft.guests;
  const table = tables.find((t) => t.id === tableId);

  return (
    <div className="register">
      <nav className="cats" aria-label="Categories">
        <button className={cat === "all" && !q ? "on" : ""} onClick={() => { setCat("all"); setQ(""); }}>
          All
        </button>
        {categories.map((c) => (
          <button key={c.id} className={cat === c.id && !q ? "on" : ""} onClick={() => { setCat(c.id); setQ(""); }}>
            {c.name}
          </button>
        ))}
      </nav>

      <section className="menu">
        <div className="menu-top">
          <input
            ref={search}
            className="input"
            placeholder="Search the menu"
            title="Press / to search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && visible[0]) {
                void tapItem(visible[0]);
                setQ("");
              }
              if (e.key === "Escape") setQ("");
            }}
          />
        </div>
        <QuickOrder onLines={(lines, meta) => {
          const id = ensureOrder();
          if (!id) return;
          if (meta) act.patchOrder(id, meta);
          act.addLines(id, lines);
        }} />
        <div className="tiles">
          {visible.map((i) => {
            const hits = i.allergens.filter((a) => allergyHits.includes(a));
            return (
              <button
                key={i.id}
                className={`tile${i.available ? "" : " out"}${hits.length ? " warn" : ""}`}
                onClick={() => void tapItem(i)}
              >
                <span className="name">{i.name}</span>
                <span className="meta">
                  <span className="num">{money(i.price, fmt)}</span>
                  {!i.available ? <span>Sold out</span> : hits.length ? <span className="strong" style={{ color: "var(--fg)" }}>Contains {hits[0]}</span> : i.modifierGroupIds.length ? <span className="faint">Options</span> : null}
                </span>
              </button>
            );
          })}
          {visible.length === 0 && <div className="empty" style={{ gridColumn: "1 / -1" }}>Nothing matches “{q}”.</div>}
        </div>
      </section>

      <aside className={`ticket${folded ? " folded" : ""}`}>
        <div className="ticket-head">
          <div className="between">
            <Seg<OrderType>
              value={type}
              onChange={setType}
              options={(["dine-in", "takeaway", "delivery"] as OrderType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
            />
            <button className="btn ghost sm" onClick={newOrder}>
              New
            </button>
          </div>
          <div className="between">
            <div className="row" style={{ minWidth: 0 }}>
              {type === "dine-in" ? (
                <button className="btn sm" onClick={() => setModal({ kind: "table" })}>
                  {table ? `Table ${table.name} · ${guests}` : "Choose table"}
                </button>
              ) : (
                <button className="btn sm" onClick={() => setModal({ kind: "details" })} style={{ maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {order?.customer.name || "Add name"}
                </button>
              )}
              <button className="btn ghost sm" onClick={() => setModal({ kind: "details" })}>
                Details
              </button>
            </div>
            <div className="row">
              {order && <span className="mute small num">#{order.number}</span>}
              {openOthers.length > 0 && (
                <button className="btn ghost sm" onClick={() => setModal({ kind: "open" })}>
                  Open {openOthers.length}
                </button>
              )}
            </div>
          </div>
          {order?.allergy && <div className="alert">Allergy: {order.allergy}</div>}
        </div>

        <TicketBody order={order} me={me} sel={sel} setSel={setSel} onEdit={(lineId) => {
          const line = order?.lines.find((l) => l.id === lineId);
          const item = items.find((i) => i.id === line?.itemId);
          if (item) setModal({ kind: "options", item, lineId });
        }} />

        <TicketFoot
          order={order}
          me={me}
          folded={folded}
          setFolded={setFolded}
          onPay={() => {
            if (!order) return;
            const sent = act.send(order.id);
            if (sent) toast(`Sent ${sent} to the kitchen`);
            setModal({ kind: "pay", orderId: order.id });
          }}
          onDiscount={() => setModal({ kind: "discount" })}
          onCleared={() => {
            setOrder(null);
            setSel(null);
          }}
        />
      </aside>

      {modal?.kind === "options" && (() => {
        const line = modal.lineId ? order?.lines.find((l) => l.id === modal.lineId) : undefined;
        return (
          <ItemOptions
            item={modal.item}
            editing={!!line}
            initial={line ? { optionIds: line.mods.map((x) => x.id), qty: line.qty, note: line.note } : undefined}
            onClose={() => setModal(null)}
            onSave={(r) => {
              if (line && order) {
                act.setLineMods(order.id, line.id, r.optionIds);
                act.setLineNote(order.id, line.id, r.note);
              } else {
                const id = ensureOrder();
                if (id) act.addLines(id, [{ itemId: modal.item.id, optionIds: r.optionIds, note: r.note, qty: r.qty }]);
              }
              setModal(null);
            }}
          />
        );
      })()}

      {modal?.kind === "table" && (
        <TablePicker
          currentOrderId={order?.id ?? null}
          tableId={tableId}
          guests={guests}
          onClose={() => setModal(null)}
          onOpenOrder={switchTo}
          onPick={(tid, g) => {
            if (order) act.patchOrder(order.id, { tableId: tid, guests: g });
            else setDraft({ ...draft, tableId: tid, guests: g });
            setModal(null);
          }}
        />
      )}

      {modal?.kind === "details" && (
        <DetailsModal
          order={order}
          type={type}
          onClose={() => setModal(null)}
          onSave={(patch) => {
            const id = ensureOrder();
            if (id) act.patchOrder(id, patch);
            setModal(null);
          }}
        />
      )}

      {modal?.kind === "discount" && order && <DiscountModal order={order} me={me} onClose={() => setModal(null)} />}

      {modal?.kind === "open" && (
        <Modal title="Open orders" onClose={() => setModal(null)}>
          <OpenList orders={openOthers} onPick={switchTo} />
        </Modal>
      )}

      {modal?.kind === "pay" && (
        <PayModal
          orderId={modal.orderId}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            setOrder(null);
            setSel(null);
            setDraft({ type: draft.type, tableId: null, guests: 2 });
          }}
        />
      )}
    </div>
  );
}

function TicketBody(props: {
  order: Order | null;
  me: Staff;
  sel: string | null;
  setSel: (id: string | null) => void;
  onEdit: (lineId: string) => void;
}) {
  const { order, me, sel, setSel } = props;
  const act = usePos.getState();
  if (!order || order.lines.length === 0) {
    return (
      <div className="lines">
        <div className="empty">Tap an item to start.</div>
      </div>
    );
  }
  const fmt = { currency: order.pricing.currency, locale: order.pricing.locale };

  async function voidLine(lineId: string, name: string) {
    const ok = await approve({ title: `Void ${name}`, detail: "It has gone to the kitchen.", reasons: VOID_REASONS, needManager: true, me });
    if (ok && order) act.voidLine(order.id, lineId, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: Date.now() });
  }

  async function compLine(lineId: string, name: string, undo: boolean) {
    if (!order) return;
    if (undo) {
      const ok = await approve({ title: `Charge for ${name} again`, reasons: [], needManager: true, me });
      if (ok) act.compLine(order.id, lineId, null);
      return;
    }
    const ok = await approve({ title: `Comp ${name}`, detail: "The guest will not pay for it.", reasons: COMP_REASONS, needManager: true, me });
    if (ok) act.compLine(order.id, lineId, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: Date.now() });
  }

  return (
    <div className="lines">
      {order.lines.map((l) => {
        const open = sel === l.id;
        const dead = !!l.voided;
        return (
          <div
            key={l.id}
            className={`line${!l.sentAt ? " fresh" : ""}${open ? " sel" : ""}${dead ? " dead" : ""}`}
            onClick={() => setSel(open ? null : l.id)}
          >
            <span className="num">{l.qty}</span>
            <div style={{ minWidth: 0 }}>
              <div className={dead ? "strike" : ""}>{l.name}</div>
              {l.mods.length > 0 && <div className="sub">{l.mods.map((x) => x.name).join(", ")}</div>}
              {l.note && <div className="sub">Note: {l.note}</div>}
              {l.voided && <div className="sub">Void · {l.voided.reason}</div>}
              {l.comp && <div className="sub">Comp · {l.comp.reason}</div>}
            </div>
            <span className={`num${l.comp ? " strike mute" : ""}`}>
              {money(l.comp ? l.qty * (l.unitPrice + l.mods.reduce((s, x) => s + x.price, 0)) : lineGross(l), fmt)}
            </span>
            {open && !dead && (
              <div className="line-tools" onClick={(e) => e.stopPropagation()}>
                {!l.sentAt ? (
                  <>
                    <div className="stepper">
                      <button onClick={() => act.setQty(order.id, l.id, l.qty - 1)} aria-label="Fewer">-</button>
                      <span className="num">{l.qty}</span>
                      <button onClick={() => act.setQty(order.id, l.id, l.qty + 1)} aria-label="More">+</button>
                    </div>
                    <button className="btn sm" onClick={() => props.onEdit(l.id)}>
                      Edit
                    </button>
                    <button className="btn sm" onClick={() => act.setQty(order.id, l.id, 0)}>
                      Remove
                    </button>
                  </>
                ) : (
                  <>
                    <span className="mute small" style={{ alignSelf: "center" }}>Sent</span>
                    <button className="btn sm" onClick={() => void voidLine(l.id, l.name)}>
                      Void
                    </button>
                  </>
                )}
                <button className="btn sm" onClick={() => void compLine(l.id, l.name, !!l.comp)}>
                  {l.comp ? "Undo comp" : "Comp"}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function TicketFoot(props: {
  order: Order | null;
  me: Staff;
  folded: boolean;
  setFolded: (v: boolean) => void;
  onPay: () => void;
  onDiscount: () => void;
  onCleared: () => void;
}) {
  const { order, me } = props;
  const act = usePos.getState();
  const settings = usePos((s) => s.settings);
  const fmt = order ? { currency: order.pricing.currency, locale: order.pricing.locale } : settings;
  const m = (n: number) => money(n, fmt);
  const t = order ? computeTotals(order) : null;
  const unsent = order ? order.lines.filter((l) => !l.sentAt && !l.voided).length : 0;
  const anySent = order ? order.lines.some((l) => l.sentAt) : false;
  const count = order ? order.lines.filter((l) => !l.voided).reduce((s, l) => s + l.qty, 0) : 0;
  const p = order?.pricing;
  const canService = !!p && p.serviceRate > 0;

  async function voidOrder() {
    if (!order) return;
    if (order.payments.length) {
      toast("Part of this bill is paid. Refund it from Orders.");
      return;
    }
    if (!anySent) {
      for (const l of order.lines) act.setQty(order.id, l.id, 0);
      act.discardIfEmpty(order.id);
      props.onCleared();
      return;
    }
    const ok = await approve({ title: `Void order #${order.number}`, detail: "Everything on it is cancelled.", reasons: ["Guest left", "Mistake", "Test order", "Other"], needManager: true, me });
    if (!ok) return;
    act.voidOrder(order.id, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: Date.now() });
    props.onCleared();
    toast(`Order #${order.number} voided`);
  }

  return (
    <>
      <button className="btn ghost only-sm" style={{ margin: "8px 16px 0", justifyContent: "space-between" }} onClick={() => props.setFolded(!props.folded)}>
        <span>{count} items</span>
        <span>{props.folded ? "Show ticket" : "Hide ticket"}</span>
      </button>
      {t && p && order && order.lines.length > 0 && (
        <div className="sums">
          <div className="between">
            <span>Subtotal</span>
            <span className="num">{m(t.subtotal)}</span>
          </div>
          {order.discount && (
            <div className="between">
              <span>
                Discount{order.discount.kind === "percent" ? ` ${order.discount.value}%` : ""}{" "}
                <button className="link" onClick={() => act.setDiscount(order.id, null)}>remove</button>
              </span>
              <span className="num">-{m(t.discount)}</span>
            </div>
          )}
          {canService && (order.service || order.type === "dine-in") && (
            <div className="between">
              <span>
                {order.service ? `${p.serviceLabel} ${p.serviceRate}%` : "No service charge"}{" "}
                <button className="link" onClick={() => act.patchOrder(order.id, { service: !order.service })}>
                  {order.service ? "remove" : "add"}
                </button>
              </span>
              <span className="num">{order.service ? m(t.service) : ""}</span>
            </div>
          )}
          {t.taxRows.map((r) => (
            <div className="between" key={r.rate}>
              <span>{p.taxInclusive ? `incl. ${p.taxLabel} ${r.rate}%` : `${p.taxLabel} ${r.rate}%`}</span>
              <span className="num">{m(r.tax)}</span>
            </div>
          ))}
          {t.rounding !== 0 && (
            <div className="between">
              <span>Round off</span>
              <span className="num">{m(t.rounding)}</span>
            </div>
          )}
          {t.paid > 0 && (
            <div className="between">
              <span>Paid</span>
              <span className="num">-{m(t.paid)}</span>
            </div>
          )}
          <div className="between total">
            <span>{t.paid > 0 ? "Left to pay" : "Total"}</span>
            <span className="num">{m(t.balance)}</span>
          </div>
        </div>
      )}
      <div className="ticket-foot">
        <div className="acts">
          <button
            className="btn lg"
            disabled={!unsent}
            onClick={() => {
              if (!order) return;
              const n = act.send(order.id);
              if (n) toast(`Sent ${n} to the kitchen`);
            }}
          >
            {unsent ? `Send ${unsent}` : anySent ? "Sent" : "Send"}
          </button>
          <button className="btn primary lg" disabled={!t || t.balance <= 0} onClick={props.onPay}>
            {t && t.balance > 0 ? `Pay ${m(t.balance)}` : "Pay"}
          </button>
        </div>
        {order && order.lines.length > 0 && (
          <div className="row" style={{ justifyContent: "space-between" }}>
            <button className="btn ghost sm" onClick={props.onDiscount}>
              Discount
            </button>
            <button
              className="btn ghost sm"
              onClick={() => {
                act.markBillPrinted(order.id);
                printNode(<Receipt order={order} />);
              }}
            >
              Print bill
            </button>
            <button className="btn ghost sm" onClick={() => void voidOrder()}>
              {anySent ? "Void order" : "Clear"}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function TablePicker(props: {
  currentOrderId: string | null;
  tableId: string | null;
  guests: number;
  onClose: () => void;
  onPick: (tableId: string, guests: number) => void;
  onOpenOrder: (orderId: string) => void;
}) {
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const [tid, setTid] = useState<string | null>(props.tableId);
  const [guests, setGuests] = useState(props.guests);
  const busy = new Map(orders.filter((o) => o.status === "open" && o.tableId && o.id !== props.currentOrderId).map((o) => [o.tableId!, o]));
  const seats = tables.find((t) => t.id === tid)?.seats ?? 4;

  return (
    <Modal title="Table" onClose={props.onClose}>
      <div className="grid-pick">
        {tables.map((t) => {
          const o = busy.get(t.id);
          return (
            <button
              key={t.id}
              type="button"
              className={`choice${tid === t.id ? " on" : ""}`}
              style={o ? { borderStyle: "dashed" } : undefined}
              onClick={() => (o ? props.onOpenOrder(o.id) : setTid(t.id))}
              title={o ? "Busy: open its order" : `${t.seats} seats`}
            >
              {t.name}
              {o ? <span className="small mute" style={{ display: "block", fontSize: 10 }}>busy</span> : null}
            </button>
          );
        })}
      </div>
      <div className="col">
        <span className="label">Guests</span>
        <div className="choices">
          {Array.from({ length: Math.max(8, seats) }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" className={`choice num${guests === n ? " on" : ""}`} style={{ minWidth: 44 }} onClick={() => setGuests(n)}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <button className="btn primary lg" disabled={!tid} onClick={() => tid && props.onPick(tid, guests)}>
        Seat
      </button>
    </Modal>
  );
}

function DetailsModal(props: {
  order: Order | null;
  type: OrderType;
  onClose: () => void;
  onSave: (patch: { customer: Order["customer"]; allergy: string; note: string }) => void;
}) {
  const o = props.order;
  const [name, setName] = useState(o?.customer.name ?? "");
  const [phone, setPhone] = useState(o?.customer.phone ?? "");
  const [address, setAddress] = useState(o?.customer.address ?? "");
  const [allergy, setAllergy] = useState(o?.allergy ?? "");
  const [note, setNote] = useState(o?.note ?? "");

  function addAllergen(a: string) {
    const has = allergy.toLowerCase().includes(a);
    if (has) return;
    setAllergy(allergy.trim() ? `${allergy.trim()}, ${a}` : a.charAt(0).toUpperCase() + a.slice(1));
  }

  return (
    <Modal title="Order details" onClose={props.onClose}>
      <div className="form" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Name">
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Phone">
          <input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        {props.type === "delivery" && (
          <Field label="Delivery address" className="full">
            <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        )}
        <Field label="Allergies" className="full" hint="Shown in bold on every kitchen ticket. Items that contain it are flagged.">
          <input className="input" value={allergy} onChange={(e) => setAllergy(e.target.value)} placeholder="None" />
        </Field>
        <div className="choices full">
          {ALLERGENS.map((a) => (
            <button key={a} type="button" className="choice" style={{ minHeight: 30, padding: "4px 10px", fontSize: 12 }} onClick={() => addAllergen(a)}>
              {a}
            </button>
          ))}
        </div>
        <Field label="Note for the kitchen" className="full">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. birthday, bring dessert with a candle" />
        </Field>
      </div>
      <button
        className="btn primary lg"
        onClick={() => props.onSave({ customer: { name: name.trim(), phone: phone.trim(), address: address.trim() }, allergy: allergy.trim(), note: note.trim() })}
      >
        Save
      </button>
    </Modal>
  );
}

function DiscountModal({ order, me, onClose }: { order: Order; me: Staff; onClose: () => void }) {
  const settings = usePos((s) => s.settings);
  const fmtM = useMoney();
  const currency = order.pricing.currency;
  const [kind, setKind] = useState<"percent" | "amount">(order.discount?.kind ?? "percent");
  const [value, setValue] = useState(
    order.discount
      ? order.discount.kind === "percent"
        ? String(order.discount.value)
        : toMajorInput(order.discount.value, currency)
      : "10",
  );
  const [reason, setReason] = useState(order.discount?.reason ?? "Regular guest");
  const subtotal = computeTotals(order).subtotal;
  const n = Number(value) || 0;
  const minor = kind === "percent" ? Math.round((subtotal * n) / 100) : toMinor(value, currency) ?? 0;
  const pctEq = subtotal ? (minor / subtotal) * 100 : 0;
  const needManager = pctEq > settings.discountApprovalOver;

  async function apply() {
    const ok = await approve({ title: "Approve discount", detail: `${fmtM(minor)} off`, reasons: [], needManager, me });
    if (!ok) return;
    usePos.getState().setDiscount(order.id, {
      kind,
      value: kind === "percent" ? n : minor,
      reason,
      by: me.id,
      approvedBy: needManager ? ok.approvedBy : null,
    });
    onClose();
  }

  return (
    <Modal title="Discount" sub={`Over ${settings.discountApprovalOver}% needs a manager`} onClose={onClose}>
      <Seg block value={kind} onChange={setKind} options={[{ value: "percent", label: "Percent" }, { value: "amount", label: "Amount" }]} />
      <div className="row">
        <input className="input num" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} style={{ height: 48, fontSize: 18 }} />
        <span className="mute" style={{ minWidth: 90, textAlign: "right" }}>{fmtM(minor)} off</span>
      </div>
      {kind === "percent" && (
        <div className="choices">
          {[5, 10, 15, 20, 25, 50, 100].map((p) => (
            <button key={p} type="button" className={`choice${n === p ? " on" : ""}`} onClick={() => setValue(String(p))}>
              {p}%
            </button>
          ))}
        </div>
      )}
      <div className="col">
        <span className="label">Reason</span>
        <div className="choices">
          {["Regular guest", "Staff", "Promotion", "Service recovery", "Manager's call"].map((r) => (
            <button key={r} type="button" className={`choice${reason === r ? " on" : ""}`} onClick={() => setReason(r)}>
              {r}
            </button>
          ))}
        </div>
      </div>
      <button className="btn primary lg" disabled={minor <= 0 || minor > subtotal} onClick={() => void apply()}>
        Apply {fmtM(minor)} off{needManager ? " · manager" : ""}
      </button>
    </Modal>
  );
}

function OpenList({ orders, onPick }: { orders: Order[]; onPick: (id: string) => void }) {
  const tables = usePos((s) => s.tables);
  const now = useNow(30_000);
  if (!orders.length) return <div className="empty">No other open orders.</div>;
  return (
    <div className="col" style={{ gap: 0 }}>
      {orders.map((o) => {
        const t = computeTotals(o);
        return (
          <button
            key={o.id}
            type="button"
            className="between"
            onClick={() => onPick(o.id)}
            style={{ padding: "12px 4px", border: 0, borderBottom: "1px solid var(--line)", background: "transparent", textAlign: "left" }}
          >
            <span>
              <span className="strong">{orderLabel(o, tables)}</span>
              <span className="mute small"> · #{o.number} · {elapsedMin(o.createdAt, now)}m</span>
            </span>
            <span className="num">{money(t.balance, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>
          </button>
        );
      })}
    </div>
  );
}
