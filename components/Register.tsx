"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { money, toMajorInput, toMinor } from "@/lib/money";
import { allergensIn, clashes, clock, missingChoices, elapsedMin, lasted, orderLabel, plural, seated, sentFrom, soldOut, TYPE_LABEL } from "@/lib/orders";
import type { OrderPatch } from "@/lib/rules";
import { useMe, useNow, useSession } from "@/lib/session";
import { hhmm, now, timeMeant } from "@/lib/clock";
import { useCurrentDay, useOrder, usePos } from "@/lib/store";
import { computeTotals, lineGross, lineUnit } from "@/lib/totals";
import { ALLERGENS, COURSES, type Guest, type Item, type Order, type OrderLine, type OrderType, type Staff } from "@/lib/types";
import { approve } from "./Approval";
import ItemOptions from "./ItemOptions";
import { openInbox } from "./Inbox";
import { serve } from "./Kitchen";
import { layered, PHONE, typing, useDragAway, useGlide, useLayer, useMedia, useSpy } from "./motion";
import OpenDay from "./OpenDay";
import PayModal from "./PayModal";
import { printNode, Receipt } from "./Print";
import QuickOrder from "./QuickOrder";
import { Field, Finder, Menu, Modal, Pick, Seg, Side, Stepper, toast, useFmt, useMoney } from "./ui";

type ModalState =
  | null
  | { kind: "options"; item: Item; lineId?: string }
  | { kind: "table" }
  | { kind: "move"; lineId: string }
  | { kind: "details" }
  | { kind: "pay"; orderId: string }
  | { kind: "discount" };

const PART_PAID = "Part of this bill is paid, so it cannot be moved";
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
  const act = usePos.getState();
  const router = useRouter();
  const orderId = useSession((s) => s.orderId);
  const setOrder = useSession((s) => s.setOrder);
  const found = useOrder(orderId);
  const order = found?.status === "open" ? found : null;

  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<{ type: OrderType; tableId: string | null; guests: number }>({ type: "dine-in", tableId: null, guests: 2 });
  const [sel, setSel] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [parts, setParts] = useState(false); // the sidebar with the parts of the menu, on a phone
  const search = useRef<HTMLInputElement>(null);

  // On a phone the ticket is a sheet that comes up from the bar at the bottom. Elsewhere it is always in view.
  const phone = useMedia(PHONE);
  const [sheet, setSheet] = useState(false);
  const ticket = useRef<HTMLElement>(null);
  const fold = useCallback(() => setSheet(false), []);
  useLayer(ticket, fold, phone && sheet);
  const drag = useDragAway(ticket, "down", fold, phone);

  // Leaving the till, or going on to another order from anywhere, should not leave an empty one behind.
  const current = order?.id;
  useEffect(
    () => () => {
      if (current) usePos.getState().discardIfEmpty(current);
    },
    [current],
  );

  /** The order that was open is finished with, however that came about: nothing of it carries over to the next. */
  const resetTill = useCallback(() => {
    setOrder(null);
    setSel(null);
    setSheet(false);
    setDraft((d) => ({ type: d.type, tableId: null, guests: 2 }));
  }, [setOrder]);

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
    resetTill();
    setModal(null);
  }, [order, orderId, paying, resetTill]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key === "/" && !layered() && el?.tagName !== "INPUT" && el?.tagName !== "TEXTAREA") {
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
      .slice(0, 8);
  }, [orders, items]);

  // The menu is one long page in parts, best sellers first. A menu short enough to see whole needs no shortcut to itself.
  const menu = useMemo(() => {
    const all = categories.map((c) => ({ id: c.id, name: c.name, items: items.filter((i) => i.categoryId === c.id) })).filter((p) => p.items.length);
    return popular.length > 3 && items.length > 12 ? [{ id: "popular", name: "Popular", items: popular }, ...all] : all;
  }, [categories, items, popular]);
  const tiles = useRef<HTMLDivElement>(null);
  const [at, jump] = useSpy(menu.map((p) => p.id), tiles);
  const rail = useGlide<HTMLElement>(q ? "" : `${at}/${menu.length}`);

  const term = q.trim().toLowerCase();
  const matches = useMemo(() => (term ? items.filter((i) => i.name.toLowerCase().includes(term)) : []), [items, term]);

  function goTo(part: string) {
    flushSync(() => {
      setQ("");
      setParts(false);
    });
    jump(part);
  }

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
    // Still in the search box: the next word typed replaces this one.
    if (q && document.activeElement === search.current) search.current?.select();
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

  function switchTo(id: string) {
    setOrder(id);
    setSel(null);
    setModal(null);
  }

  function setType(type: OrderType) {
    if (order) act.patchOrder(order.id, { type });
    else setDraft({ ...draft, type, tableId: type === "dine-in" ? draft.tableId : null });
  }

  function send() {
    if (!order || !readyToSend(order)) return;
    const n = act.send(order.id);
    // On a phone the way back to the floor is behind the menu button, so after sending it is offered here.
    if (n) toast(`Sent ${n} to the kitchen`, phone && seated(order) ? { label: "Tables", run: () => router.push("/tables") } : undefined);
  }

  function pay() {
    if (!order || !readyToSend(order)) return;
    const sent = act.send(order.id);
    if (sent) toast(`Sent ${sent} to the kitchen`);
    if (act.closeFree(order.id)) {
      resetTill();
      toast(`Order #${order.number} closed, nothing to pay`);
    } else setModal({ kind: "pay", orderId: order.id });
  }

  const type = order?.type ?? draft.type;
  const tableId = order ? order.tableId : draft.tableId;
  const guests = order ? order.guests : draft.guests;
  const have = new Map<string, number>();
  for (const l of order?.lines ?? []) if (!l.voided) have.set(l.itemId, (have.get(l.itemId) ?? 0) + l.qty);
  const tile = (i: Item) => {
    // Where the ticket is out of sight, a tap too many is taken back on the dish itself.
    const last = phone ? [...(order?.lines ?? [])].reverse().find((l) => l.itemId === i.id && !l.sentAt && !l.voided) : undefined;
    return (
      <Tile
        key={i.id}
        item={i}
        have={have.get(i.id) ?? 0}
        clash={i.allergens.filter((a) => allergyHits.includes(a))}
        onTap={() => void tapItem(i)}
        onLess={order && last ? () => oneLess(order, last) : undefined}
      />
    );
  };

  return (
    <div className="register">
      {!phone && (
        <div className="rail">
          <nav className="glide" ref={rail} aria-label="Parts of the menu">
            {menu.map((p) => (
              <button key={p.id} type="button" className={at === p.id && !q ? "on" : ""} aria-current={at === p.id && !q ? "true" : undefined} onClick={() => goTo(p.id)}>
                {p.name}
              </button>
            ))}
          </nav>
        </div>
      )}

      <section className="menu">
        <div className="menu-top">
          <Finder
            q={q}
            setQ={setQ}
            input={search}
            label="Search the menu"
            short={phone ? "Search" : undefined}
            before={
              phone && menu.length > 1 ? (
                <Pick label="Parts of the menu" onClick={() => setParts(true)}>
                  {menu.find((p) => p.id === at)?.name ?? "Menu"}
                </Pick>
              ) : undefined
            }
            after={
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
            }
            onEnter={() => {
              if (!matches[0]) return;
              void tapItem(matches[0]);
              setQ("");
            }}
          />
        </div>
        <div className="tiles" ref={tiles}>
          {term ? (
            <div className="tile-grid">
              {matches.map(tile)}
              {matches.length === 0 && (
                <div className="empty" style={{ gridColumn: "1 / -1" }}>
                  Nothing matches &ldquo;{q.trim()}&rdquo;.
                </div>
              )}
            </div>
          ) : (
            menu.map((p) => (
              <section key={p.id} id={`s-${p.id}`} aria-label={p.name}>
                <h2 className="tile-head">{p.name}</h2>
                <div className="tile-grid">{p.items.map(tile)}</div>
              </section>
            ))
          )}
          {!term && menu.length === 0 && <div className="empty">No dishes yet. Add some in Setup, Menu.</div>}
        </div>
      </section>

      <div className="ticket-shade" data-open={(phone && sheet) || undefined} onClick={fold} />
      <aside ref={ticket} className="ticket" data-open={sheet || undefined} tabIndex={-1} aria-label="Ticket" {...(phone ? { role: "dialog", "aria-modal": true } : {})}>
        <div className="ticket-head">
          <div className="only-phone sheet-top" onPointerDown={drag}>
            <span className="modal-title">Ticket</span>
            <button type="button" className="btn ghost sm" onClick={fold}>
              Back to the menu
            </button>
          </div>
          <div className="between">
            <Seg<OrderType>
              label="Kind of order"
              value={type}
              onChange={setType}
              options={(["dine-in", "takeaway", "delivery"] as OrderType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
            />
            <button type="button" className="btn ghost sm" onClick={resetTill}>
              New
            </button>
          </div>
          <TicketWho order={order} type={type} tableId={tableId} guests={guests} onTable={() => setModal({ kind: "table" })} onDetails={() => setModal({ kind: "details" })} onOpen={switchTo} />
          {order?.allergy && <div className="alert">Allergy: {order.allergy}</div>}
          {order && <NextBar order={order} />}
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
          onMove={(lineId) => (order?.payments.length ? toast(PART_PAID) : setModal({ kind: "move", lineId }))}
        />

        <TicketFoot
          order={order}
          me={me}
          onSend={send}
          onPay={pay}
          onDiscount={() => setModal({ kind: "discount" })}
          onVoided={resetTill}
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

      {phone && <Dock order={order} type={type} tableId={tableId} onOpen={() => setSheet(true)} onTable={() => setModal({ kind: "table" })} onSend={send} onPay={pay} />}

      {parts && (
        <Side title="Menu" onClose={() => setParts(false)}>
          {menu.map((p) => (
            <button key={p.id} type="button" className="side-row" aria-current={at === p.id ? "true" : undefined} onClick={() => goTo(p.id)}>
              {p.name}
              <span className="mute small num">{p.items.length}</span>
            </button>
          ))}
        </Side>
      )}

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
            } else toast(PART_PAID);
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
          most={order.lines.find((l) => l.id === modal.lineId)?.qty}
          onClose={() => setModal(null)}
          onFree={(tid, _guests, qty) => {
            // Someone may have paid on another device meanwhile. Then no table is opened for it either.
            const id = order.payments.length ? null : usePos.getState().createOrder({ type: "dine-in", tableId: tid, guests: 1 }, me.id);
            if (id && usePos.getState().moveLines(order.id, [modal.lineId], id, qty)) toast("Moved");
            else toast(PART_PAID);
            setSel(null);
            setModal(null);
          }}
          onBusy={(target, qty) => {
            if (usePos.getState().moveLines(order.id, [modal.lineId], target.id, qty)) toast("Moved");
            else toast(PART_PAID);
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

      {modal?.kind === "pay" && (
        <PayModal
          orderId={modal.orderId}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            resetTill();
          }}
          onTables={() => {
            setModal(null);
            resetTill();
            router.push("/tables");
          }}
        />
      )}
    </div>
  );
}

/** Takes a line that has not been sent off the ticket, with a way back. */
function removeLine(order: Order, line: OrderLine) {
  const index = order.lines.findIndex((l) => l.id === line.id);
  const snapshot = structuredClone(line);
  usePos.getState().setQty(order.id, line.id, 0);
  toast(`Removed ${line.name}`, { label: "Undo", run: () => usePos.getState().restoreLine(order.id, snapshot, index) });
}

function oneLess(order: Order, line: OrderLine) {
  if (line.qty > 1) usePos.getState().setQty(order.id, line.id, line.qty - 1);
  else removeLine(order, line);
}

function Tile(props: { item: Item; have: number; clash: string[]; onTap: () => void; onLess?: () => void }) {
  return (
    <div className="tile-box" data-less={props.onLess ? "" : undefined}>
      <TileFace {...props} />
      {props.onLess && (
        <button type="button" className="tile-less" aria-label={`One less ${props.item.name}`} onClick={props.onLess}>
          &minus;
        </button>
      )}
    </div>
  );
}

function TileFace({ item, have, clash, onTap }: { item: Item; have: number; clash: string[]; onTap: () => void }) {
  const fmt = useFmt();
  const out = soldOut(item);
  return (
    <button type="button" className={`tile${out ? " out" : ""}${clash.length && !out ? " warn" : ""}`} onClick={onTap}>
      <span className="tile-top">
        <span className="name">{item.name}</span>
        {have > 0 && (
          <span className="have num" aria-label={`${have} on the ticket`}>
            {have}
          </span>
        )}
      </span>
      <span className="meta">
        <span className="num">{money(item.price, fmt)}</span>
        {out ? (
          <span>Sold out</span>
        ) : clash.length ? (
          <span className="strong">Contains {clash[0]}</span>
        ) : item.stock != null && item.stock <= 10 ? (
          <span className="strong">{item.stock} left</span>
        ) : item.modifierGroupIds.length ? (
          <span className="small">Options</span>
        ) : null}
      </span>
    </button>
  );
}

/** At the bottom of a phone: what the order is and comes to, which opens the ticket, and the one thing to do next. */
function Dock(props: { order: Order | null; type: OrderType; tableId: string | null; onOpen: () => void; onTable: () => void; onSend: () => void; onPay: () => void }) {
  const { order } = props;
  const tables = usePos((s) => s.tables);
  const next = useNext(order);
  const table = tables.find((t) => t.id === props.tableId);
  const { m, t, count, unsent, free } = useBill(order);
  // The button rests for a moment after each press, so a second tap on the same spot does not start taking payment.
  const [done, setDone] = useState("");
  useEffect(() => {
    if (!done) return;
    const wait = setTimeout(() => setDone(""), 1200);
    return () => clearTimeout(wait);
  }, [done]);
  const main = (label: string, after: string, run: () => void) => (
    <button
      type="button"
      className="btn primary"
      onClick={() => {
        setDone(after);
        run();
      }}
    >
      {label}
    </button>
  );
  const name = order ? orderLabel(order, tables) : table ? `Table ${table.name}` : TYPE_LABEL[props.type];
  const hint = next.sent ? "New order from their phone" : next.ready.length ? `Ready at ${next.ready.join(" and ")}` : "Tap a dish to add it";
  return (
    <div className="dock">
      {order?.allergy && <div className="alert dock-alert cut">Allergy: {order.allergy}</div>}
      <button type="button" className="dock-open" aria-haspopup="dialog" onClick={props.onOpen}>
        <span className="dock-what">
          <span className="strong cut" style={{ display: "block" }}>
            {name}
          </span>
          <span className="mute small cut" style={{ display: "block" }}>
            {count && t && !((next.sent || next.ready.length) && !unsent) ? (
              <>
                {plural(count, "item")} · <span className="num">{m(t.balance)}</span>
              </>
            ) : (
              hint
            )}
          </span>
        </span>
      </button>
      {done && !unsent ? (
        <button type="button" className="btn" disabled>
          {done}
        </button>
      ) : unsent ? (
        main(`Send ${unsent}`, "Sent", props.onSend)
      ) : next.sent ? (
        <button type="button" className="btn primary" onClick={next.check}>
          Check
        </button>
      ) : next.ready.length ? (
        main("Served", "Served", next.serve)
      ) : next.course && !next.cooking ? (
        main(`Start ${next.course.toLowerCase()}`, "Started", next.start)
      ) : t && (t.balance > 0 || free) ? (
        <button type="button" className="btn primary" onClick={props.onPay}>
          {t.balance > 0 ? "Pay" : "Close bill"}
        </button>
      ) : props.type === "dine-in" && !props.tableId && tables.length > 0 ? (
        <button type="button" className="btn" onClick={props.onTable}>
          Choose table
        </button>
      ) : null}
    </div>
  );
}

/** What the ticket and the phone's bar both say about an order. */
function useBill(order: Order | null) {
  const settings = usePos((s) => s.settings);
  const fmt = order ? { currency: order.pricing.currency, locale: order.pricing.locale } : settings;
  const t = order ? computeTotals(order) : null;
  const live = order?.lines.filter((l) => !l.voided) ?? [];
  return {
    m: (n: number) => money(n, fmt),
    t,
    count: live.reduce((n, l) => n + l.qty, 0),
    unsent: live.filter((l) => !l.sentAt).reduce((n, l) => n + l.qty, 0),
    // Everything was given free: there is nothing to pay, but the bill still has to be closed.
    free: !!order && !!t && t.balance <= 0 && order.lines.some((l) => l.comp),
  };
}

function TicketWho(props: {
  order: Order | null;
  type: OrderType;
  tableId: string | null;
  guests: number;
  onTable: () => void;
  onDetails: () => void;
  onOpen: (id: string) => void;
}) {
  const tables = usePos((s) => s.tables);
  const locale = usePos((s) => s.settings.locale);
  const table = tables.find((t) => t.id === props.tableId);
  const o = props.order;
  return (
    <div className="ticket-who">
      <div className="row">
        {props.type === "dine-in" ? (
          <button type="button" className="btn sm" onClick={props.onTable}>
            {table ? `Table ${table.name} · ${plural(props.guests, "guest")}` : "Choose table"}
          </button>
        ) : (
          <button type="button" className="btn sm" onClick={props.onDetails}>
            <span className="cut">
              {o?.customer.name || "Add name"}
              {o?.readyBy ? ` · ${clock(o.readyBy, locale)}` : ""}
            </span>
          </button>
        )}
        <button type="button" className="btn ghost sm" onClick={props.onDetails}>
          Details
        </button>
      </div>
      <div className="row">
        {o && <span className="mute small num">#{o.number}</span>}
        <OpenOrders but={o?.id} onPick={props.onOpen} />
      </div>
    </div>
  );
}

/** The other bills still open, behind one button. */
function OpenOrders({ but, onPick }: { but?: string; onPick: (id: string) => void }) {
  const orders = usePos((s) => s.orders);
  const tables = usePos((s) => s.tables);
  const time = useNow(30_000);
  const open = orders.filter((o) => o.status === "open" && o.lines.length > 0 && o.id !== but);
  if (!open.length) return null;
  return (
    <Menu
      className="ghost sm"
      label={`Open ${open.length}`}
      title="Other open orders"
      items={open.map((o) => ({
        label: orderLabel(o, tables),
        note: `#${o.number} · ${lasted(elapsedMin(o.createdAt, time))}`,
        end: <span className="num">{money(computeTotals(o).balance, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>,
        run: () => onPick(o.id),
      }))}
    />
  );
}

/** What an order needs from its server besides sending and paying: food to carry out, or a later course to start. */
function useNext(order: Order | null) {
  const all = usePos((s) => s.tickets);
  const mine = order ? all.filter((t) => t.orderId === order.id) : [];
  const ready = mine.filter((t) => t.status === "ready");
  const held = mine.filter((t) => t.status === "held");
  const asked = usePos((s) => s.guestOrders);
  const course = held.length ? (COURSES[Math.min(...held.map((t) => t.course))] ?? "Next course") : null;
  return {
    /** The table has sent something from a phone that is not on this bill yet. */
    sent: !!order?.tableId && sentFrom(order.tableId, asked).length > 0,
    check: () => openInbox(order?.tableId),
    ready: [...new Set(ready.map((t) => t.station))],
    serve: () => serve(ready),
    cooking: mine.some((t) => t.status === "new"),
    course,
    start() {
      if (!order) return;
      usePos.getState().fireNext(order.id);
      toast(`${course} sent to the kitchen`);
    },
  };
}

/** Shown only while there is something to do: one tap says the food is out, or tells the kitchen to start the next course. */
function NextBar({ order }: { order: Order }) {
  const next = useNext(order);
  return (
    <>
      {next.sent && (
        <div className="fire">
          <span className="strong">New order from their phone</span>
          <button type="button" className="btn primary sm" onClick={next.check}>
            Check
          </button>
        </div>
      )}
      {next.ready.length > 0 && (
        <div className="fire">
          <span className="strong">Ready at {next.ready.join(" and ")}</span>
          <button type="button" className="btn primary sm" onClick={next.serve}>
            Served
          </button>
        </div>
      )}
      {next.course && (
        <div className="fire">
          <span>{next.course} waiting</span>
          <button type="button" className="btn primary sm" onClick={next.start}>
            Start {next.course.toLowerCase()}
          </button>
        </div>
      )}
    </>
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
        <div className="empty">Tap a dish to start.</div>
      </div>
    );
  }
  const fmt = { currency: order.pricing.currency, locale: order.pricing.locale };

  const courses = [...new Set(order.lines.filter((l) => !l.voided).map((l) => l.course))].sort((a, b) => a - b);
  const grouped = coursing && courses.filter((c) => c > 0).length > 1;
  const heldCourses = new Set(tickets.filter((t) => t.orderId === order.id && t.status === "held").map((t) => t.course));

  async function voidLine(line: OrderLine) {
    const ok = await approve({ title: `Void ${line.name}`, detail: "It has gone to the kitchen. The kitchen screen will show it as void.", reasons: VOID_REASONS, needManager: true, okLabel: "Void", hold: 700, most: line.qty, me });
    if (ok && order) act.voidLine(order.id, line.id, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: now() }, ok.qty);
  }

  async function compLine(line: OrderLine) {
    if (!order) return;
    if (line.comp) {
      const ok = await approve({ title: `Charge for ${line.name} again`, reasons: [], needManager: true, me });
      if (ok) act.compLine(order.id, line.id, null);
      return;
    }
    const ok = await approve({ title: `Give ${line.name} free`, detail: "The guest will not pay for it.", reasons: COMP_REASONS, needManager: true, okLabel: "Give free", most: line.qty, me });
    if (ok) act.compLine(order.id, line.id, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: now() }, ok.qty);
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
        <div className="line-end">
          {!l.sentAt && !dead && (
            <span className="plus-minus" onClick={(e) => e.stopPropagation()}>
              <button type="button" aria-label={l.qty === 1 ? `Remove ${l.name}` : `One less ${l.name}`} onClick={() => oneLess(order, l)}>
                &minus;
              </button>
              <button type="button" aria-label={`One more ${l.name}`} onClick={() => !act.setQty(order.id, l.id, l.qty + 1) && toast(`No more ${l.name} left`)}>
                +
              </button>
            </span>
          )}
          <span className={`num${l.comp ? " strike mute" : ""}`}>{money(l.comp ? l.qty * lineUnit(l) : lineGross(l), fmt)}</span>
        </div>
        {open && !dead && (
          <div className="line-tools" onClick={(e) => e.stopPropagation()}>
            {!l.sentAt ? (
              <>
                <button className="btn sm" onClick={() => props.onEdit(l.id)}>Edit</button>
                <button className="btn sm" onClick={() => removeLine(order, l)}>Remove</button>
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
  onSend: () => void;
  onPay: () => void;
  onDiscount: () => void;
  onVoided: () => void;
  onCleared: (snapshot: Order, text: string) => void;
}) {
  const { order, me } = props;
  const act = usePos.getState();
  const { m, t, unsent, free } = useBill(order);
  const anySent = order ? order.lines.some((l) => l.sentAt) : false;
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
    const ok = await approve({ title: `Void order #${order.number}`, detail: "Everything on it is cancelled, and the kitchen is told.", reasons: ["Guest left", "Mistake", "Test order", "Other"], needManager: true, okLabel: "Void the order", hold: 1100, me });
    if (!ok) return;
    act.voidOrder(order.id, { reason: ok.reason, by: me.id, approvedBy: ok.approvedBy, at: now() });
    props.onVoided();
    toast(`Order #${order.number} voided`);
  }

  return (
    <>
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
              <span>{p.taxInclusive ? `Includes ${p.taxLabel} ${r.rate}%` : `${p.taxLabel} ${r.rate}%`}</span>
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
  most?: number; // more than one is being moved: ask how many of them
  onClose: () => void;
  onFree: (tableId: string, guests: number, qty: number) => void;
  onBusy: (target: Order, qty: number) => void | "ask";
  onMerge?: (target: Order) => void;
  onOpenOther?: (target: Order) => void;
}) {
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const asked = usePos((s) => s.guestOrders);
  const [tid, setTid] = useState<string | null>(props.tableId);
  const [guests, setGuests] = useState(props.guests);
  const [asking, setAsking] = useState<Order | null>(null);
  const most = props.most ?? 1;
  const [qty, setQty] = useState(most);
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
    <Modal
      title={props.title}
      onClose={props.onClose}
      foot={
        props.askGuests && (
          <button type="button" className="btn primary lg" disabled={!tid} onClick={() => tid && props.onFree(tid, guests, qty)}>
            {tid ? `Seat ${plural(guests, "guest")} at table ${tables.find((t) => t.id === tid)?.name ?? ""}` : "Pick a table"}
          </button>
        )
      }
    >
      {most > 1 && (
        <div className="between">
          <span className="label">How many of the {most}</span>
          <Stepper value={qty} min={1} max={most} onChange={setQty} />
        </div>
      )}
      <div className="grid-pick">
        {tables.map((t) => {
          const o = busy.get(t.id);
          const sent = !o && t.id !== props.current?.tableId && sentFrom(t.id, asked).length > 0;
          return (
            <button
              key={t.id}
              type="button"
              className={`choice${tid === t.id ? " on" : ""}${o || sent ? " taken" : ""}`}
              onClick={() => {
                if (sent) {
                  // People are sitting there already, and their order comes first.
                  props.onClose();
                  return openInbox(t.id);
                }
                if (!o) return props.askGuests ? setTid(t.id) : props.onFree(t.id, 1, qty);
                if (props.onBusy(o, qty) === "ask") setAsking(o);
              }}
            >
              {t.name}
              <span>{sent ? "new order" : o ? "in use" : plural(t.seats, "seat")}</span>
            </button>
          );
        })}
      </div>
      {props.askGuests && (
        <Field label="Guests" group>
          <div className="choices">
            {Array.from({ length: Math.max(8, seats) }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" className={`choice num${guests === n ? " on" : ""}`} onClick={() => setGuests(n)}>
                {n}
              </button>
            ))}
          </div>
        </Field>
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

  const timeValue = readyBy ? hhmm(readyBy) : "";

  function save() {
    // Only what was changed here is saved, so an allergy someone adds on another device meanwhile is kept.
    const patch: OrderPatch = {};
    const c = { name: name.trim(), phone: phone.trim(), address: address.trim() };
    if (c.name !== (start?.customer.name ?? "") || c.phone !== (start?.customer.phone ?? "") || c.address !== (start?.customer.address ?? "")) patch.customer = c;
    if (allergy.trim() !== (start?.allergy ?? "")) patch.allergy = allergy.trim();
    if (note.trim() !== (start?.note ?? "")) patch.note = note.trim();
    if (takeaway && readyBy !== (start?.readyBy ?? null)) patch.readyBy = readyBy;
    props.onSave(patch);
  }

  return (
    <Modal
      enter
      title="Order details"
      onClose={props.onClose}
      foot={
        <button type="button" className="btn primary lg" onClick={save}>
          Save
        </button>
      }
    >
      <div className="form">
        <Field label="Phone">
          <input className="input" inputMode="tel" autoFocus={typing()} value={phone} onChange={(e) => { setPhone(e.target.value); setPicked(null); }} placeholder="Finds regulars" />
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
          <Field label="Ready by" className="full" group>
            <div className="choices">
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
                aria-label="Another time"
                style={{ width: 120 }}
                value={timeValue}
                onChange={(e) => {
                  setReadyBy(timeMeant(e.target.value));
                }}
              />
            </div>
          </Field>
        )}
        <Field label="Allergies" className="full" hint="Shown in bold on every kitchen ticket. Items that contain it are flagged.">
          <input className="input" value={allergy} onChange={(e) => setAllergy(e.target.value)} placeholder="None" />
        </Field>
        <div className="choices full">
          {ALLERGENS.map((a) => (
            <button key={a} type="button" className="choice few" onClick={() => addAllergen(a)}>
              {a}
            </button>
          ))}
        </div>
        <Field label="Note for the kitchen" className="full">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. birthday, bring dessert with a candle" />
        </Field>
      </div>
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
    <Modal
      enter
      title="Discount"
      sub={`Over ${settings.discountApprovalOver}% needs a manager`}
      onClose={onClose}
      foot={
        <button type="button" className="btn primary lg" disabled={minor <= 0 || minor > subtotal} onClick={() => void apply()}>
          Take {fmtM(minor)} off{needManager ? " · manager" : ""}
        </button>
      }
    >
      <Seg block value={kind} onChange={setKind} options={[{ value: "percent", label: "Percent" }, { value: "amount", label: "Amount" }]} />
      <div className="row">
        <input className="input num big" inputMode="decimal" aria-label={kind === "percent" ? "Percent off" : "Amount off"} value={value} onChange={(e) => setValue(e.target.value)} />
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
      <Field label="Reason" group>
        <div className="choices">
          {["Regular guest", "Staff", "Promotion", "Service recovery", "Manager's call"].map((r) => (
            <button key={r} type="button" className={`choice${reason === r ? " on" : ""}`} onClick={() => setReason(r)}>
              {r}
            </button>
          ))}
        </div>
      </Field>
    </Modal>
  );
}
