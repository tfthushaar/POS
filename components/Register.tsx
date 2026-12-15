"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { money, toMajorInput, toMinor } from "@/lib/money";
import { allergensIn, clashes, clock, missingChoices, elapsedMin, orderLabel, plural, seated, soldOut, TYPE_LABEL } from "@/lib/orders";
import type { OrderPatch } from "@/lib/rules";
import { useMe, useNow, useSession } from "@/lib/session";
import { now } from "@/lib/clock";
import { useCurrentDay, useOrder, usePos } from "@/lib/store";
import { computeTotals, lineGross, lineUnit } from "@/lib/totals";
import { ALLERGENS, COURSES, type Guest, type Item, type Order, type OrderLine, type OrderType, type Staff } from "@/lib/types";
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
  | { kind: "move"; lineId: string }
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
  const orders = usePos((s) => s.orders);
  const groups = usePos((s) => s.modifierGroups);
  const fmt = useFmt();
  const act = usePos.getState();
  const orderId = useSession((s) => s.orderId);
  const setOrder = useSession((s) => s.setOrder);
  const found = useOrder(orderId);
  const order = found?.status === "open" ? found : null;

  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<{ type: OrderType; tableId: string | null; guests: number }>({ type: "dine-in", tableId: null, guests: 2 });
  const [sel, setSel] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [folded, setFolded] = useState(true);
  const search = useRef<HTMLInputElement>(null);

  // Leaving the till with an empty order should not leave a ghost order behind.
  const current = useRef<string | null>(null);
  current.current = order?.id ?? null;
  useEffect(
    () => () => {
      if (current.current) usePos.getState().discardIfEmpty(current.current);
    },
    [],
  );

  // Paid, voided or cleared on another device while it was open here.
  const was = useRef<{ id: string; number: number } | null>(null);
  const paying = modal?.kind === "pay";
  useEffect(() => {
    if (order) {
      was.current = { id: order.id, number: order.number };
      return;
    }
    if (!orderId || paying) return;
    if (was.current) toast(`Order #${was.current.number} was finished on another device`);
    was.current = null;
    setOrder(null);
    setSel(null);
    setModal(null);
  }, [order, orderId, paying, setOrder]);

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

  // Best sellers from past orders, so the usual things are one tap away.
  const popular = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of orders) {
      if (o.status !== "paid") continue;
      for (const l of o.lines) if (!l.voided) counts.set(l.itemId, (counts.get(l.itemId) ?? 0) + l.qty);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => items.find((i) => i.id === id))
      .filter((i): i is Item => !!i)
      .slice(0, 12);
  }, [orders, items]);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (term) return items.filter((i) => i.name.toLowerCase().includes(term));
    if (cat === "popular") return popular;
    return cat === "all" ? items : items.filter((i) => i.categoryId === cat);
  }, [items, cat, q, popular]);

  /** Before sending: a dish still needing a required choice is opened to choose it, and nothing is sent. */
  function readyToSend(o: Order): boolean {
    for (const l of o.lines) {
      if (l.sentAt || l.voided) continue;
      const missing = missingChoices(l.itemId, l.mods.map((m) => m.id), items, groups);
      if (!missing.length) continue;
      toast(`Choose ${missing.join(" and ").toLowerCase()} for ${l.name} first`);
      const item = items.find((i) => i.id === l.itemId);
      if (item) setModal({ kind: "options", item, lineId: l.id });
      return false;
    }
    return true;
  }

  function ensureOrder(): string | null {
    if (order) return order.id;
    const id = act.createOrder(draft, me.id);
    if (id) setOrder(id);
    return id;
  }

  function addToOrder(lines: { itemId: string; optionIds: string[]; note: string; qty: number }[]) {
    const id = ensureOrder();
    if (!id) return;
    const short = act.addLines(id, lines);
    if (short.length) toast(`Not enough left: ${[...new Set(short)].join(", ")}`);
  }

  async function tapItem(item: Item) {
    if (soldOut(item)) {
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
    addToOrder([{ itemId: item.id, optionIds: [], note: "", qty: 1 }]);
  }

  function resetTill() {
    setOrder(null);
    setSel(null);
    setFolded(true);
    setDraft((d) => ({ type: d.type, tableId: null, guests: 2 }));
  }

  function newOrder() {
    if (order) act.discardIfEmpty(order.id);
    resetTill();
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

  return (
    <div className="register">
      <nav className="cats" aria-label="Categories">
        <button className={cat === "all" && !q ? "on" : ""} onClick={() => { setCat("all"); setQ(""); }}>
          All
        </button>
        {popular.length > 0 && (
          <button className={cat === "popular" && !q ? "on" : ""} onClick={() => { setCat("popular"); setQ(""); }}>
            Popular
          </button>
        )}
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
          <QuickOrder
            order={order}
            onAdd={(lines, meta) => {
              const id = ensureOrder();
              if (!id) return;
              if (Object.keys(meta).length) act.patchOrder(id, meta);
              const short = act.addLines(id, lines);
              if (short.length) toast(`Not enough left: ${[...new Set(short)].join(", ")}`);
              else toast(`Added ${plural(lines.reduce((n, l) => n + l.qty, 0), "item")}`);
            }}
          />
        </div>
        <div className="tiles">
          {visible.map((i) => {
            const out = soldOut(i);
            const hits = i.allergens.filter((a) => allergyHits.includes(a));
            return (
              <button key={i.id} className={`tile${out ? " out" : ""}${hits.length && !out ? " warn" : ""}`} onClick={() => void tapItem(i)}>
                <span className="name">{i.name}</span>
                <span className="meta">
                  <span className="num">{money(i.price, fmt)}</span>
                  {out ? (
                    <span>Sold out</span>
                  ) : hits.length ? (
                    <span className="strong" style={{ color: "var(--fg)" }}>Contains {hits[0]}</span>
                  ) : i.stock != null && i.stock <= 10 ? (
                    <span className="strong" style={{ color: "var(--fg)" }}>{i.stock} left</span>
                  ) : i.modifierGroupIds.length ? (
                    <span className="faint">Options</span>
                  ) : null}
                </span>
              </button>
            );
          })}
          {visible.length === 0 && (
            <div className="empty" style={{ gridColumn: "1 / -1" }}>
              {q ? `Nothing matches "${q}".` : "No items here yet. Add some in Setup, Menu."}
            </div>
          )}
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
          <TicketWho order={order} type={type} tableId={tableId} guests={guests} openCount={openOthers.length} onTable={() => setModal({ kind: "table" })} onDetails={() => setModal({ kind: "details" })} onOpen={() => setModal({ kind: "open" })} />
          {order?.allergy && <div className="alert">Allergy: {order.allergy}</div>}
          {order && <FireBar order={order} />}
        </div>

        <TicketBody
          order={order}
          me={me}
          sel={sel}
          setSel={setSel}
          onEdit={(lineId) => {
            const line = order?.lines.find((l) => l.id === lineId);
            const item = items.find((i) => i.id === line?.itemId);
            if (item) setModal({ kind: "options", item, lineId });
          }}
          onMove={(lineId) => setModal({ kind: "move", lineId })}
        />

        <TicketFoot
          order={order}
          me={me}
          folded={folded}
          setFolded={setFolded}
          onSend={() => {
            if (!order || !readyToSend(order)) return;
            const n = act.send(order.id);
            if (n) toast(`Sent ${n} to the kitchen`);
          }}
          onPay={() => {
            if (!order || !readyToSend(order)) return;
            const sent = act.send(order.id);
            if (sent) toast(`Sent ${sent} to the kitchen`);
            if (act.closeFree(order.id)) {
              resetTill();
              toast(`Order #${order.number} closed, nothing to pay`);
            } else setModal({ kind: "pay", orderId: order.id });
          }}
          onDiscount={() => setModal({ kind: "discount" })}
          onCleared={(snapshot, text) => {
            resetTill();
            toast(text, {
              label: "Undo",
              run: () => {
                if (usePos.getState().restoreOrder(snapshot)) setOrder(snapshot.id);
                else toast("Someone has been seated there since");
              },
            });
          }}
        />
      </aside>

      {modal?.kind === "options" &&
        (() => {
          const line = modal.lineId ? order?.lines.find((l) => l.id === modal.lineId) : undefined;
          return (
            <ItemOptions
              item={modal.item}
              editing={!!line}
              initial={line ? { optionIds: line.mods.map((x) => x.id), qty: line.qty, note: line.note } : undefined}
              onClose={() => setModal(null)}
              onSave={(r) => {
                if (line && order) {
                  act.editLine(order.id, line.id, r.optionIds, r.note);
                } else {
                  addToOrder([{ itemId: modal.item.id, optionIds: r.optionIds, note: r.note, qty: r.qty }]);
                }
                setModal(null);
              }}
            />
          );
        })()}

      {modal?.kind === "table" && (
        <TablePicker
          title="Choose a table"
          current={order}
          tableId={tableId}
          guests={guests}
          askGuests
          onClose={() => setModal(null)}
          onFree={(tid, g) => {
            if (order) act.patchOrder(order.id, { tableId: tid, guests: g });
            else setDraft({ ...draft, tableId: tid, guests: g });
            setModal(null);
          }}
          onBusy={(target) => {
            if (!order || order.lines.length === 0) return switchTo(target.id);
            return "ask";
          }}
          onMerge={(target) => {
            if (!order) return;
            if (usePos.getState().mergeInto(order.id, target.id)) {
              setOrder(target.id);
              toast("Orders joined");
            } else toast("Part of this bill is paid, so it cannot be moved.");
            setModal(null);
          }}
          onOpenOther={(target) => switchTo(target.id)}
        />
      )}

      {modal?.kind === "move" && order && (
        <TablePicker
          title={`Move ${order.lines.find((l) => l.id === modal.lineId)?.name ?? "item"} to`}
          current={order}
          tableId={null}
          guests={1}
          onClose={() => setModal(null)}
          onFree={(tid) => {
            const id = usePos.getState().createOrder({ type: "dine-in", tableId: tid, guests: 1 }, me.id);
            if (id && usePos.getState().moveLines(order.id, [modal.lineId], id)) toast("Moved");
            else toast("Part of this bill is paid, so items cannot be moved.");
            setSel(null);
            setModal(null);
          }}
          onBusy={(target) => {
            if (usePos.getState().moveLines(order.id, [modal.lineId], target.id)) toast("Moved");
            else toast("Part of this bill is paid, so items cannot be moved.");
            setSel(null);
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
            const id = Object.keys(patch).length ? ensureOrder() : null;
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
            resetTill();
          }}
        />
      )}
    </div>
  );
}

function TicketWho(props: {
  order: Order | null;
  type: OrderType;
  tableId: string | null;
  guests: number;
  openCount: number;
  onTable: () => void;
  onDetails: () => void;
  onOpen: () => void;
}) {
  const tables = usePos((s) => s.tables);
  const locale = usePos((s) => s.settings.locale);
  const table = tables.find((t) => t.id === props.tableId);
  const o = props.order;
  return (
    <div className="ticket-who">
      <div className="row">
        {props.type === "dine-in" ? (
          <button className="btn sm" onClick={props.onTable}>
            {table ? `Table ${table.name} · ${plural(props.guests, "guest")}` : "Choose table"}
          </button>
        ) : (
          <button className="btn sm" onClick={props.onDetails} style={{ maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis" }}>
            {o?.customer.name || "Add name"}
            {o?.readyBy ? ` · ${clock(o.readyBy, locale)}` : ""}
          </button>
        )}
        <button className="btn ghost sm" onClick={props.onDetails}>
          Details
        </button>
      </div>
      <div className="row">
        {o && <span className="mute small num">#{o.number}</span>}
        {props.openCount > 0 && (
          <button className="btn ghost sm" onClick={props.onOpen}>
            Open {props.openCount}
          </button>
        )}
      </div>
    </div>
  );
}

/** Shown only while a later course is waiting: one tap tells the kitchen to start it. */
function FireBar({ order }: { order: Order }) {
  const tickets = usePos((s) => s.tickets);
  const held = tickets.filter((t) => t.orderId === order.id && t.status === "held");
  if (!held.length) return null;
  const next = Math.min(...held.map((t) => t.course));
  const name = COURSES[next] ?? "next course";
  return (
    <div className="fire">
      <span>{name} waiting</span>
      <button
        className="btn primary sm"
        onClick={() => {
          usePos.getState().fireNext(order.id);
          toast(`${name} sent to the kitchen`);
        }}
      >
        Start {name.toLowerCase()}
      </button>
    </div>
  );
}

function TicketBody(props: {
  order: Order | null;
  me: Staff;
  sel: string | null;
  setSel: (id: string | null) => void;
  onEdit: (lineId: string) => void;
  onMove: (lineId: string) => void;
}) {
  const { order, me, sel, setSel } = props;
  const coursing = usePos((s) => s.settings.coursing);
  const tickets = usePos((s) => s.tickets);
  const menuItems = usePos((s) => s.items);
  const menuGroups = usePos((s) => s.modifierGroups);
  const act = usePos.getState();
  if (!order || order.lines.length === 0) {
    return (
      <div className="lines">
        <div className="empty">Tap an item to start.</div>
      </div>
    );
  }
  const fmt = { currency: order.pricing.currency, locale: order.pricing.locale };

  const courses = [...new Set(order.lines.filter((l) => !l.voided).map((l) => l.course))].sort((a, b) => a - b);
  const grouped = coursing && courses.filter((c) => c > 0).length > 1;
  const heldCourses = new Set(tickets.filter((t) => t.orderId === order.id && t.status === "held").map((t) => t.course));

  function removeLine(line: OrderLine) {
    if (!order) return;
    const index = order.lines.findIndex((l) => l.id === line.id);
    const snapshot = structuredClone(line);
    act.setQty(order.id, line.id, 0);
    setSel(null);
    toast(`Removed ${line.name}`, { label: "Undo", run: () => usePos.getState().restoreLine(order.id, snapshot, index) });
  }

  async function voidLine(line: OrderLine) {
    const ok = await approve({ title: `Void ${line.name}`, detail: "It has gone to the kitchen. The kitchen screen will show it as void.", reasons: VOID_REASONS, needManager: true, me });
    if (ok && order) act.voidLine(order.id, line.id, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: now() });
  }

  async function compLine(line: OrderLine) {
    if (!order) return;
    if (line.comp) {
      const ok = await approve({ title: `Charge for ${line.name} again`, reasons: [], needManager: true, me });
      if (ok) act.compLine(order.id, line.id, null);
      return;
    }
    const ok = await approve({ title: `Give ${line.name} free`, detail: "The guest will not pay for it.", reasons: COMP_REASONS, needManager: true, me });
    if (ok) act.compLine(order.id, line.id, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: now() });
  }

  function again(line: OrderLine) {
    if (!order) return;
    if (!menuItems.some((i) => i.id === line.itemId)) {
      toast(`${line.name} is no longer on the menu`);
      return;
    }
    const short = act.addLines(order.id, [{ itemId: line.itemId, optionIds: line.mods.map((m) => m.id), note: line.note, qty: line.qty }]);
    if (short.length) toast(`Not enough ${line.name} left`);
    else toast(`Added ${line.qty} more ${line.name}`);
  }

  const needsFor = (l: OrderLine) => missingChoices(l.itemId, l.mods.map((m) => m.id), menuItems, menuGroups);
  const clashFor = (l: OrderLine) => clashes(menuItems.find((i) => i.id === l.itemId)?.allergens ?? [], order.allergy);

  const row = (l: OrderLine) => {
    const open = sel === l.id;
    const dead = !!l.voided;
    return (
      <div key={l.id} className={`line${!l.sentAt ? " fresh" : ""}${open ? " sel" : ""}${dead ? " dead" : ""}`} onClick={() => setSel(open ? null : l.id)}>
        <span className="num">{l.qty}</span>
        <div style={{ minWidth: 0 }}>
          <div className={dead ? "strike" : ""}>{l.name}</div>
          {l.mods.length > 0 && <div className="sub">{l.mods.map((x) => x.name).join(", ")}</div>}
          {l.note && <div className="sub">Note: {l.note}</div>}
          {l.voided && <div className="sub">Void · {l.voided.reason}</div>}
          {l.comp && <div className="sub">Free · {l.comp.reason}</div>}
          {!dead && clashFor(l).length > 0 && <div className="sub clash">Contains {clashFor(l).join(", ")}</div>}
          {!l.sentAt && !dead && needsFor(l).length > 0 && <div className="sub clash">Choose {needsFor(l).join(" and ").toLowerCase()}</div>}
        </div>
        <span className={`num${l.comp ? " strike mute" : ""}`}>{money(l.comp ? l.qty * lineUnit(l) : lineGross(l), fmt)}</span>
        {open && !dead && (
          <div className="line-tools" onClick={(e) => e.stopPropagation()}>
            {!l.sentAt ? (
              <>
                <div className="stepper">
                  <button onClick={() => (l.qty === 1 ? removeLine(l) : act.setQty(order.id, l.id, l.qty - 1))} aria-label="One fewer">-</button>
                  <span className="num">{l.qty}</span>
                  <button onClick={() => { if (!act.setQty(order.id, l.id, l.qty + 1)) toast(`No more ${l.name} left`); }} aria-label="One more">+</button>
                </div>
                <button className="btn sm" onClick={() => props.onEdit(l.id)}>Edit</button>
                <button className="btn sm" onClick={() => removeLine(l)}>Remove</button>
              </>
            ) : (
              <>
                <button className="btn sm" onClick={() => again(l)}>Again</button>
                <button className="btn sm" onClick={() => void voidLine(l)}>Void</button>
              </>
            )}
            <button className="btn sm" onClick={() => props.onMove(l.id)}>Move</button>
            <button className="btn sm" onClick={() => void compLine(l)}>{l.comp ? "Charge again" : "Free"}</button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="lines">
      {grouped
        ? courses.map((c) => (
            <div key={c}>
              <div className="course-head">
                <span>{COURSES[c]}</span>
                {heldCourses.has(c) && <span>Waiting</span>}
              </div>
              {order.lines.filter((l) => l.course === c).map(row)}
            </div>
          ))
        : order.lines.map(row)}
      {grouped && order.lines.filter((l) => l.voided && !courses.includes(l.course)).map(row)}
    </div>
  );
}

function TicketFoot(props: {
  order: Order | null;
  me: Staff;
  folded: boolean;
  setFolded: (v: boolean) => void;
  onSend: () => void;
  onPay: () => void;
  onDiscount: () => void;
  onCleared: (snapshot: Order, text: string) => void;
}) {
  const { order, me } = props;
  const act = usePos.getState();
  const settings = usePos((s) => s.settings);
  const tables = usePos((s) => s.tables);
  const fmt = order ? { currency: order.pricing.currency, locale: order.pricing.locale } : settings;
  const m = (n: number) => money(n, fmt);
  const t = order ? computeTotals(order) : null;
  const unsent = order ? order.lines.filter((l) => !l.sentAt && !l.voided).reduce((n, l) => n + l.qty, 0) : 0;
  const anySent = order ? order.lines.some((l) => l.sentAt) : false;
  // Everything was given free: there is nothing to pay, but the bill still has to be closed.
  const free = !!order && !!t && t.balance <= 0 && order.lines.some((l) => l.comp);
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
      const snapshot = structuredClone(order);
      for (const l of order.lines) act.setQty(order.id, l.id, 0);
      act.discardIfEmpty(order.id);
      props.onCleared(snapshot, `Order #${snapshot.number} cleared`);
      return;
    }
    const ok = await approve({ title: `Void order #${order.number}`, detail: "Everything on it is cancelled, and the kitchen is told.", reasons: ["Guest left", "Mistake", "Test order", "Other"], needManager: true, me });
    if (!ok) return;
    act.voidOrder(order.id, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: now() });
    useSession.getState().setOrder(null);
    toast(`Order #${order.number} voided`);
  }

  return (
    <>
      {props.folded && order?.allergy && <div className="alert only-sm fold-alert">Allergy: {order.allergy}</div>}
      <button className="btn only-sm fold-btn" onClick={() => props.setFolded(!props.folded)}>
        <span className="fold-what">
          {!props.folded ? "Back to the menu" : [order && (order.tableId || order.customer.name) ? orderLabel(order, tables) : "", count ? plural(count, "item") : order ? "" : "Ticket is empty", count && t ? m(t.balance) : ""].filter(Boolean).join(" · ")}
        </span>
        <span className="strong">{props.folded ? "View ticket" : "Close"}</span>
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
            onClick={props.onSend}
          >
            {unsent ? `Send ${unsent}` : anySent ? "All sent" : "Send"}
          </button>
          <button className="btn primary lg" disabled={!t || (t.balance <= 0 && !free)} onClick={props.onPay}>
            {t && t.balance > 0 ? `Pay ${m(t.balance)}` : free ? "Close bill" : "Pay"}
          </button>
        </div>
        {order && order.lines.length === 0 && seated(order) && (
          <div className="row more-acts" style={{ justifyContent: "flex-end" }}>
            <button
              className="btn ghost sm"
              onClick={() => {
                const snapshot = structuredClone(order);
                if (act.freeTable(order.id)) props.onCleared(snapshot, `${orderLabel(snapshot, usePos.getState().tables)} is free`);
              }}
            >
              Guests left, free the table
            </button>
          </div>
        )}
        {order && order.lines.length > 0 && (
          <div className="row more-acts" style={{ justifyContent: "space-between" }}>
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

/**
 * Pick a table. Free tables call `onFree`. A busy table calls `onBusy`; when that returns "ask",
 * the picker offers to open that table's order or join this order onto it.
 */
function TablePicker(props: {
  title: string;
  current: Order | null;
  tableId: string | null;
  guests: number;
  askGuests?: boolean;
  onClose: () => void;
  onFree: (tableId: string, guests: number) => void;
  onBusy: (target: Order) => void | "ask";
  onMerge?: (target: Order) => void;
  onOpenOther?: (target: Order) => void;
}) {
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const [tid, setTid] = useState<string | null>(props.tableId);
  const [guests, setGuests] = useState(props.guests);
  const [asking, setAsking] = useState<Order | null>(null);
  const busy = new Map(orders.filter((o) => o.status === "open" && o.tableId && o.id !== props.current?.id).map((o) => [o.tableId!, o]));
  const seats = tables.find((t) => t.id === tid)?.seats ?? 4;

  if (asking) {
    const name = tables.find((t) => t.id === asking.tableId)?.name ?? "";
    return (
      <Modal title={`Table ${name} already has an order`} onClose={props.onClose}>
        <div className="col">
          <button className="btn lg" onClick={() => props.onOpenOther?.(asking)}>
            Open table {name}
          </button>
          <button className="btn primary lg" onClick={() => props.onMerge?.(asking)}>
            Join this order onto table {name}
          </button>
          <span className="mute small">Joining moves every item here onto table {name}, including what the kitchen already has.</span>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={props.title} onClose={props.onClose}>
      <div className="grid-pick">
        {tables.map((t) => {
          const o = busy.get(t.id);
          return (
            <button
              key={t.id}
              type="button"
              className={`choice${tid === t.id ? " on" : ""}`}
              style={o ? { borderStyle: "dashed" } : undefined}
              onClick={() => {
                if (!o) return props.askGuests ? setTid(t.id) : props.onFree(t.id, 1);
                if (props.onBusy(o) === "ask") setAsking(o);
              }}
            >
              {t.name}
              <span className="small mute" style={{ display: "block", fontSize: 10 }}>{o ? "in use" : plural(t.seats, "seat")}</span>
            </button>
          );
        })}
      </div>
      {props.askGuests && (
        <>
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
          <button className="btn primary lg" disabled={!tid} onClick={() => tid && props.onFree(tid, guests)}>
            {tid ? `Seat ${plural(guests, "guest")} at table ${tables.find((t) => t.id === tid)?.name ?? ""}` : "Pick a table"}
          </button>
        </>
      )}
    </Modal>
  );
}

function DetailsModal(props: {
  order: Order | null;
  type: OrderType;
  onClose: () => void;
  onSave: (patch: OrderPatch) => void;
}) {
  const o = props.order;
  const [start] = useState(o);
  const guestsList = usePos((s) => s.guests);
  const orders = usePos((s) => s.orders);
  const locale = usePos((s) => s.settings.locale);
  const time = useNow(60_000);
  const [name, setName] = useState(o?.customer.name ?? "");
  const [phone, setPhone] = useState(o?.customer.phone ?? "");
  const [address, setAddress] = useState(o?.customer.address ?? "");
  const [allergy, setAllergy] = useState(o?.allergy ?? "");
  const [note, setNote] = useState(o?.note ?? "");
  const [readyBy, setReadyBy] = useState<number | null>(o?.readyBy ?? null);
  const [picked, setPicked] = useState<Guest | null>(guestsList.find((g) => g.id === o?.guestId) ?? null);
  const takeaway = props.type !== "dine-in";

  const matches = useMemo(() => {
    if (picked) return [];
    const digits = phone.replace(/\D/g, "");
    const n = name.trim().toLowerCase();
    if (digits.length < 3 && n.length < 2) return [];
    return guestsList
      .filter((g) => (digits.length >= 3 && g.phone.replace(/\D/g, "").includes(digits)) || (n.length >= 2 && g.name.toLowerCase().includes(n)))
      .slice(0, 4);
  }, [guestsList, phone, name, picked]);

  const visits = (g: Guest) => orders.filter((x) => x.guestId === g.id && x.status === "paid").length + (g.past?.visits ?? 0);

  function pick(g: Guest) {
    setPicked(g);
    setName(g.name);
    setPhone(g.phone);
    if (g.allergy && !allergy.toLowerCase().includes(g.allergy.toLowerCase())) setAllergy(allergy ? `${allergy}, ${g.allergy}` : g.allergy);
  }

  function addAllergen(a: string) {
    if (allergy.toLowerCase().includes(a)) return;
    setAllergy(allergy.trim() ? `${allergy.trim()}, ${a}` : a.charAt(0).toUpperCase() + a.slice(1));
  }

  const timeValue = readyBy ? new Date(readyBy).toTimeString().slice(0, 5) : "";

  return (
    <Modal title="Order details" onClose={props.onClose}>
      <div className="form" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Phone">
          <input className="input" inputMode="tel" autoFocus value={phone} onChange={(e) => { setPhone(e.target.value); setPicked(null); }} placeholder="Finds regulars" />
        </Field>
        <Field label="Name">
          <input className="input" value={name} onChange={(e) => { setName(e.target.value); setPicked(null); }} />
        </Field>
        {matches.length > 0 && (
          <div className="suggest full">
            {matches.map((g) => (
              <button key={g.id} type="button" onClick={() => pick(g)}>
                <span>
                  <span className="strong">{g.name || "No name"}</span> <span className="mute">{g.phone}</span>
                </span>
                <span className="mute small">{plural(visits(g), "visit")}</span>
              </button>
            ))}
          </div>
        )}
        {picked && (
          <div className="note full">
            <span className="strong" style={{ color: "var(--fg)" }}>{picked.name}</span> · {plural(visits(picked), "visit")}
            {picked.allergy ? ` · allergy: ${picked.allergy}` : ""}
            {picked.note ? ` · ${picked.note}` : ""}
          </div>
        )}
        {props.type === "delivery" && (
          <Field label="Delivery address" className="full">
            <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        )}
        {takeaway && (
          <div className="col full">
            <span className="label">Ready by</span>
            <div className="row wrap">
              <button type="button" className={`choice${readyBy == null ? " on" : ""}`} onClick={() => setReadyBy(null)}>
                As soon as possible
              </button>
              {[15, 30, 45, 60].map((m) => {
                const at = Math.ceil((time + m * 60_000) / 300_000) * 300_000;
                return (
                  <button key={m} type="button" className={`choice${readyBy === at ? " on" : ""}`} onClick={() => setReadyBy(at)}>
                    {clock(at, locale)}
                  </button>
                );
              })}
              <input
                className="input"
                type="time"
                style={{ width: 120 }}
                value={timeValue}
                onChange={(e) => {
                  const [h, mi] = e.target.value.split(":").map(Number);
                  if (Number.isNaN(h) || Number.isNaN(mi)) return setReadyBy(null);
                  const d = new Date();
                  d.setHours(h, mi, 0, 0);
                  setReadyBy(d.getTime());
                }}
              />
            </div>
          </div>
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
        onClick={() => {
          // Only what was changed here is saved, so an allergy someone adds on another device meanwhile is kept.
          const patch: OrderPatch = {};
          const c = { name: name.trim(), phone: phone.trim(), address: address.trim() };
          if (c.name !== (start?.customer.name ?? "") || c.phone !== (start?.customer.phone ?? "") || c.address !== (start?.customer.address ?? "")) patch.customer = c;
          if (allergy.trim() !== (start?.allergy ?? "")) patch.allergy = allergy.trim();
          if (note.trim() !== (start?.note ?? "")) patch.note = note.trim();
          if (takeaway && readyBy !== (start?.readyBy ?? null)) patch.readyBy = readyBy;
          props.onSave(patch);
        }}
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
    order.discount ? (order.discount.kind === "percent" ? String(order.discount.value) : toMajorInput(order.discount.value, currency)) : "10",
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
    usePos.getState().setDiscount(order.id, { kind, value: kind === "percent" ? n : minor, reason, by: me.id, approvedBy: needManager ? ok.approvedBy : null });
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
        Take {fmtM(minor)} off{needManager ? " · manager" : ""}
      </button>
    </Modal>
  );
}

function OpenList({ orders, onPick }: { orders: Order[]; onPick: (id: string) => void }) {
  const tables = usePos((s) => s.tables);
  const time = useNow(30_000);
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
              <span className="mute small"> · #{o.number} · {elapsedMin(o.createdAt, time)} min</span>
            </span>
            <span className="num">{money(t.balance, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>
          </button>
        );
      })}
    </div>
  );
}
