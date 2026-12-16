"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { money, toMajorInput, toMinor } from "@/lib/money";
import { now } from "@/lib/clock";
import { clock, orderLabel, plural, samePhone, uid } from "@/lib/orders";
import { BY_GUEST } from "@/lib/rules";
import { useMe, useSession } from "@/lib/session";
import { usePos } from "@/lib/store";
import { computeTotals, lineGross } from "@/lib/totals";
import type { Guest, Order, PayMethod } from "@/lib/types";
import { approve } from "./Approval";
import { selectAll, typing, useMedia, WIDE } from "./motion";
import { printNode, Receipt } from "./Print";
import { Field, Finder, HoldButton, Modal, Seg, toast } from "./ui";

type Tab = "orders" | "guests";
type Filter = "open" | "paid" | "void" | "all";
const METHOD: Record<PayMethod, string> = { card: "Card", cash: "Cash", upi: "UPI", other: "Other" };
const PAGE = 60; // rows drawn at first, so months of orders open as quickly as one evening's

/** Both lists share one screen, so going from one to the other changes what is listed and moves nothing else. */
export default function OrdersList() {
  const wide = useMedia(WIDE);
  const [tab, setTab] = useState<Tab>("orders");
  const [q, setQ] = useState("");
  const page = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const orders = useOrders(tab === "orders", wide, q);
  const guests = useGuests(tab === "guests", wide, q);
  const on = tab === "orders" ? orders : guests;
  return (
    <div ref={page} className="split">
      <div ref={list} className="split-list">
        <div className="split-head">
          <Finder
            q={q}
            setQ={setQ}
            label={tab === "orders" ? "Number, name, table or phone" : "Name or phone"}
            short="Search"
            before={
              <Seg<Tab>
                label="What to look at"
                value={tab}
                onChange={(t) => {
                  setTab(t);
                  setQ("");
                  for (const box of [page, list]) box.current?.scrollTo(0, 0);
                }}
                options={[
                  { value: "orders", label: "Orders" },
                  { value: "guests", label: "Guests" },
                ]}
              />
            }
            after={on.add}
          />
          {on.filters}
        </div>
        <div className="split-rows" onKeyDown={(e) => walk(e, wide)}>
          {on.rows}
        </div>
      </div>
      <div className="split-side">{wide && on.about}</div>
      {!wide && on.about}
      {on.over}
    </div>
  );
}

/** What one of the lists puts on the screen. */
interface Listed {
  add?: ReactNode;
  filters?: ReactNode;
  rows: ReactNode;
  about: ReactNode;
  over?: ReactNode;
}

/**
 * Which row is open. A small screen shows what was tapped. A large one always shows something, and stays with it
 * when the list moves on, so a new order coming in never takes away what someone is in the middle of.
 */
function usePicked<T>(wide: boolean, rows: T[], all: T[], id: (row: T) => string): [T | undefined, (id: string | null) => void] {
  const [pick, setPick] = useState<{ id: string; wide: boolean } | null>(null);
  const has = (row: T) => id(row) === pick?.id;
  const row = wide ? (rows.find(has) ?? rows[0]) : pick && !pick.wide ? all.find(has) : undefined;
  const shown = row && id(row);
  useEffect(() => {
    if (wide && shown) setPick((p) => (p?.id === shown && p.wide ? p : { id: shown, wide }));
  }, [wide, shown]);
  return [row, (to) => setPick(to === null ? null : { id: to, wide })];
}

/** Up and down walk through the list. With room for both, what is walked to shows alongside straight away. */
function walk(e: KeyboardEvent<HTMLElement>, open: boolean) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".item-row")];
  const next = rows[rows.indexOf(document.activeElement as HTMLElement) + step];
  if (!next) return;
  e.preventDefault();
  next.focus();
  if (open) next.click();
}

/** What was picked from a list: beside it on a large screen, in a dialog on a small one. */
function About(props: { side: boolean; title: string; sub: string; acts: ReactNode; children: ReactNode; onClose: () => void }) {
  if (!props.side) {
    return (
      <Modal title={props.title} sub={props.sub} onClose={props.onClose} foot={props.acts} wide>
        {props.children}
      </Modal>
    );
  }
  return (
    <div className="about">
      <div className="about-head">
        <div>
          <h1 className="h1">{props.title}</h1>
          <div className="mute">{props.sub}</div>
        </div>
        <div className="row">{props.acts}</div>
      </div>
      <div className="col" style={{ gap: 16 }}>
        {props.children}
      </div>
    </div>
  );
}

/* ---------- orders ---------- */

function useOrders(on: boolean, wide: boolean, q: string): Listed {
  const orders = usePos((s) => s.orders);
  const tables = usePos((s) => s.tables);
  const staff = usePos((s) => s.staff);
  const currentDayId = usePos((s) => s.currentDayId);
  const locale = usePos((s) => s.settings.locale);
  const [filter, setFilter] = useState<Filter>("all");
  const [today, setToday] = useState(true);
  const [most, setMost] = useState(PAGE);

  const list = useMemo(() => {
    if (!on) return [];
    const term = q.trim().toLowerCase();
    return orders
      .filter((o) => (!today || o.dayId === currentDayId) && o.lines.length > 0)
      .filter((o) => filter === "all" || o.status === filter)
      .filter((o) => {
        if (!term) return true;
        const hay = `${o.number} ${orderLabel(o, tables)} ${o.customer.name} ${o.customer.phone}`.toLowerCase();
        return hay.includes(term);
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [on, orders, tables, filter, today, q, currentDayId]);
  const [selected, open] = usePicked(wide, list, orders, (o) => o.id);

  return {
    filters: (
      <div className="row wrap">
        <Seg<Filter>
          label="Which orders"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "open", label: "Open" },
            { value: "paid", label: "Paid" },
            { value: "void", label: "Void" },
          ]}
        />
        <Seg<string>
          label="Which days"
          value={today ? "today" : "every"}
          onChange={(v) => setToday(v === "today")}
          options={[
            { value: "today", label: "Today" },
            { value: "every", label: "All days" },
          ]}
        />
      </div>
    ),
    rows: (
      <>
        {list.slice(0, most).map((o) => {
          const items = o.lines.filter((l) => !l.voided).reduce((s, l) => s + l.qty, 0);
          const who = o.staffId === BY_GUEST ? "Guest's phone" : staff.find((s) => s.id === o.staffId)?.name;
          const day = today ? "" : `${new Date(o.createdAt).toLocaleDateString(locale, { day: "numeric", month: "short" })}, `;
          return (
            <button key={o.id} type="button" className={`item-row${o.status === "void" ? " gone" : ""}`} aria-current={(wide && o === selected) || undefined} onClick={() => open(o.id)}>
              <span className="strong cut">{orderLabel(o, tables)}</span>
              <span className="num strong">{money(computeTotals(o).total, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>
              <span className="small cut">
                #{o.number} · {day}
                {clock(o.createdAt, locale)} · {who ? `${who} · ` : ""}
                {plural(items, "item")}
              </span>
              <span className="small">{o.status === "open" ? <span className="tag inv">Open</span> : statusText(o)}</span>
            </button>
          );
        })}
        {list.length > most && (
          <button type="button" className="btn ghost block" onClick={() => setMost(most + PAGE * 2)}>
            Show more
          </button>
        )}
        {list.length === 0 && (
          <div className="empty">
            <p>No orders here.</p>
            {today && q.trim() && (
              <button type="button" className="btn" onClick={() => setToday(false)}>
                Look in all days
              </button>
            )}
          </div>
        )}
      </>
    ),
    about: selected && <OrderDetail key={selected.id} side={wide} order={selected} onClose={() => open(null)} />,
  };
}

/** How it was settled. An open order is marked instead, because it is the one still needing something. */
function statusText(o: Order): string {
  if (o.status === "void") return "Void";
  const methods = [...new Set(o.payments.map((p) => METHOD[p.method]))].join(" + ") || "Paid";
  return o.refunds.length ? `${methods} · refunded` : methods;
}

function OrderDetail({ order, side, onClose }: { order: Order; side: boolean; onClose: () => void }) {
  const tables = usePos((s) => s.tables);
  const staff = usePos((s) => s.staff);
  const me = useMe()!;
  const setOrder = useSession((s) => s.setOrder);
  const router = useRouter();
  const [refunding, setRefunding] = useState(false);
  const fmt = { currency: order.pricing.currency, locale: order.pricing.locale };
  const m = (n: number) => money(n, fmt);
  const t = computeTotals(order);
  const who = (id: string | null) => (id === BY_GUEST ? "Guest's phone" : (staff.find((s) => s.id === id)?.name ?? ""));
  const refundable = t.paid + t.tip - t.refunded;
  const when = new Date(order.createdAt).toLocaleString(fmt.locale, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

  const acts = (
    <>
      {order.status === "paid" && refundable > 0 && (
        <button
          type="button"
          className={`btn${side ? "" : " lg"}`}
          onClick={() => {
            if (!usePos.getState().currentDayId) return toast("Start the day on the Order screen first. A refund belongs to the day it is given.");
            setRefunding(true);
          }}
        >
          Refund
        </button>
      )}
      <button type="button" className={`btn${side ? "" : " lg grow"}`} onClick={() => printNode(<Receipt order={order} />)}>
        {order.status === "paid" ? "Print receipt" : "Print bill"}
      </button>
      {order.status === "open" && (
        <button
          type="button"
          className={`btn primary${side ? "" : " lg"}`}
          onClick={() => {
            setOrder(order.id);
            router.push("/order");
          }}
        >
          Open on the till
        </button>
      )}
    </>
  );

  return (
    <>
      <About side={side} title={orderLabel(order, tables)} sub={[`#${order.number}`, when, who(order.staffId)].filter(Boolean).join(" · ")} acts={acts} onClose={onClose}>
        {order.allergy && <div className="alert">Allergy: {order.allergy}</div>}
        <div className="kv">
          {order.lines.map((l) => (
            <div key={l.id} className={l.voided ? "sub" : ""}>
              <span>
                <span className="num">{l.qty}</span> {l.voided ? <s>{l.name}</s> : l.name}
                {l.mods.length > 0 && <span className="row-note">{l.mods.map((x) => x.name).join(", ")}</span>}
                {l.voided && <span className="row-note">Void: {l.voided.reason}</span>}
                {l.comp && <span className="row-note">Free: {l.comp.reason}</span>}
              </span>
              <span className="num">{l.voided || l.comp ? "-" : m(lineGross(l))}</span>
            </div>
          ))}
          {t.discount > 0 && (
            <div className="sub">
              <span>Discount · {order.discount?.reason}</span>
              <span className="num">-{m(t.discount)}</span>
            </div>
          )}
          {t.service > 0 && (
            <div className="sub">
              <span>{order.pricing.serviceLabel}</span>
              <span className="num">{m(t.service)}</span>
            </div>
          )}
          {t.taxRows.map((r) => (
            <div className="sub" key={r.rate}>
              <span>
                {order.pricing.taxInclusive ? "Includes " : ""}
                {order.pricing.taxLabel} {r.rate}%
              </span>
              <span className="num">{m(r.tax)}</span>
            </div>
          ))}
          <div className="total">
            <span>Total</span>
            <span className="num">{m(t.total)}</span>
          </div>
        </div>
        {(order.payments.length > 0 || order.refunds.length > 0 || order.voidInfo) && (
          <div className="kv">
            {order.payments.map((p) => (
              <div key={p.id} className="sub">
                <span>
                  {METHOD[p.method]} · {clock(p.at, fmt.locale)} · {who(p.by)}
                  {p.tip ? ` · tip ${m(p.tip)}` : ""}
                </span>
                <span className="num">{m(p.amount + p.tip)}</span>
              </div>
            ))}
            {order.refunds.map((r) => (
              <div key={r.id} className="sub">
                <span>
                  Refund · {METHOD[r.method]} · {r.reason} · approved by {who(r.approvedBy)}
                </span>
                <span className="num">-{m(r.amount)}</span>
              </div>
            ))}
            {order.status === "paid" && t.balance < 0 && (
              <div className="strong">
                <span>Paid too much. Give this back with Refund.</span>
                <span className="num">{m(-t.balance)}</span>
              </div>
            )}
            {order.voidInfo && (
              <div className="sub">
                <span>
                  Voided · {order.voidInfo.reason} · approved by {who(order.voidInfo.approvedBy)}
                </span>
              </div>
            )}
          </div>
        )}
      </About>
      {refunding && (
        <RefundModal
          order={order}
          max={refundable}
          hold={me.role === "manager"}
          onClose={() => setRefunding(false)}
          onDone={async (amount, method, reason) => {
            const ok = await approve({ title: `Refund ${m(amount)}`, detail: `Order #${order.number} · ${reason}`, reasons: [], needManager: true, me });
            if (!ok) return;
            const done = usePos.getState().refund(order.id, { amount, method, reason, by: me.id, approvedBy: ok.approvedBy });
            setRefunding(false);
            toast(done ? `Refunded ${m(amount)}` : "The refund could not be made. Check the day is open.");
          }}
        />
      )}
    </>
  );
}

/** A manager holds the button. Anyone else presses it and a manager's PIN is asked for. */
function RefundModal(props: { order: Order; max: number; hold: boolean; onClose: () => void; onDone: (amount: number, method: PayMethod, reason: string) => void }) {
  const currency = props.order.pricing.currency;
  const over = -computeTotals(props.order).balance;
  const [value, setValue] = useState(toMajorInput(over > 0 ? Math.min(over, props.max) : props.max, currency));
  const [method, setMethod] = useState<PayMethod>(props.order.payments[0]?.method ?? "card");
  const [reason, setReason] = useState(over > 0 ? "Overcharged" : "Quality issue");
  const amount = toMinor(value, currency) ?? 0;
  const fmt = { currency, locale: props.order.pricing.locale };
  const ways = [...new Set(props.order.payments.map((p) => p.method))];
  const wrong = amount <= 0 || amount > props.max;
  const go = () => props.onDone(amount, method, reason);
  return (
    <Modal
      title="Refund"
      sub={`Order #${props.order.number} · up to ${money(props.max, fmt)}${ways.length === 1 ? `, paid by ${METHOD[ways[0]].toLowerCase()}` : ""}`}
      onClose={props.onClose}
      foot={
        props.hold ? (
          <HoldButton className="btn primary lg" ms={1000} disabled={wrong} onHold={go}>
            Hold to refund {money(amount, fmt)}
          </HoldButton>
        ) : (
          <button type="button" className="btn primary lg" disabled={wrong} onClick={go}>
            Refund {money(amount, fmt)} · manager
          </button>
        )
      }
    >
      <Field label="Amount">
        <input className="input num big" inputMode="decimal" value={value} onFocus={selectAll} onChange={(e) => setValue(e.target.value)} />
      </Field>
      {ways.length > 1 && (
        <Field group label="Give it back by">
          <Seg<PayMethod> block label="Give it back by" value={method} onChange={setMethod} options={ways.map((x) => ({ value: x, label: METHOD[x] }))} />
        </Field>
      )}
      <Field group label="Reason">
        <div className="choices">
          {["Quality issue", "Wrong order", "Overcharged", "Guest complaint", "Other"].map((r) => (
            <button key={r} type="button" className={`choice${reason === r ? " on" : ""}`} onClick={() => setReason(r)}>
              {r}
            </button>
          ))}
        </div>
      </Field>
    </Modal>
  );
}

/* ---------- guests ---------- */

interface Regular {
  g: Guest;
  visits: number;
  spent: number;
  last: number;
}

function useGuests(on: boolean, wide: boolean, q: string): Listed {
  const guests = usePos((s) => s.guests);
  const orders = usePos((s) => s.orders);
  const locale = usePos((s) => s.settings.locale);
  const currency = usePos((s) => s.settings.currency);
  const [edit, setEdit] = useState<Guest | null>(null);
  const [most, setMost] = useState(PAGE);

  const all = useMemo(() => {
    if (!on) return [];
    return guests
      .map((g): Regular => {
        const mine = orders.filter((o) => o.guestId === g.id && o.status === "paid");
        return {
          g,
          visits: mine.length + (g.past?.visits ?? 0),
          spent: mine.reduce((s, o) => s + computeTotals(o).total, g.past?.spent ?? 0),
          last: mine.reduce((m, o) => Math.max(m, o.closedAt ?? o.createdAt), g.past?.last ?? 0),
        };
      })
      .sort((a, b) => b.last - a.last || a.g.name.localeCompare(b.g.name));
  }, [on, guests, orders]);
  const term = q.trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  const rows = all.filter(({ g }) => !term || g.name.toLowerCase().includes(term) || (digits.length >= 3 && g.phone.replace(/\D/g, "").includes(digits)));
  const [selected, open] = usePicked(wide, rows, all, (r) => r.g.id);

  return {
    add: (
      <button type="button" className="btn" aria-label="Add a guest" onClick={() => setEdit({ id: uid(), name: "", phone: "", allergy: "", note: "", createdAt: now() })}>
        Add
      </button>
    ),
    rows: (
      <>
        {rows.slice(0, most).map((r) => (
          <button key={r.g.id} type="button" className="item-row" aria-current={(wide && r === selected) || undefined} onClick={() => open(r.g.id)}>
            <span className="strong cut">{r.g.name || "No name"}</span>
            <span className="num strong">{money(r.spent, { currency, locale })}</span>
            <span className="small cut">
              <span className="num">{r.g.phone}</span>
              {r.g.allergy ? `${r.g.phone ? " · " : ""}Allergy: ${r.g.allergy}` : ""}
            </span>
            <span className="small">{r.visits ? plural(r.visits, "visit") : "New"}</span>
          </button>
        ))}
        {rows.length > most && (
          <button type="button" className="btn ghost block" onClick={() => setMost(most + PAGE * 2)}>
            Show more
          </button>
        )}
        {rows.length === 0 && <div className="empty">{term ? "No one here by that name or number." : "No guests yet. They are added when you take a phone number on an order or a booking."}</div>}
      </>
    ),
    about: selected && <GuestDetail side={wide} r={selected} onEdit={() => setEdit(selected.g)} onClose={() => open(null)} />,
    over: edit && (
      <GuestModal
        guest={edit}
        onClose={() => setEdit(null)}
        onSaved={() => {
          setEdit(null);
          if (wide) open(edit.id);
        }}
      />
    ),
  };
}

function GuestDetail({ r, side, onEdit, onClose }: { r: Regular; side: boolean; onEdit: () => void; onClose: () => void }) {
  const { g } = r;
  const orders = usePos((s) => s.orders);
  const tables = usePos((s) => s.tables);
  const locale = usePos((s) => s.settings.locale);
  const currency = usePos((s) => s.settings.currency);
  const history = useMemo(
    () =>
      orders
        .filter((o) => o.guestId === g.id && o.lines.length)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 8),
    [orders, g.id],
  );
  return (
    <About
      side={side}
      title={g.name || "No name"}
      sub={g.phone || "No phone number"}
      onClose={onClose}
      acts={
        <button type="button" className={`btn${side ? "" : " lg grow"}`} onClick={onEdit}>
          Edit
        </button>
      }
    >
      {g.allergy && <div className="alert">Allergy: {g.allergy}</div>}
      {g.note && <div className="note">{g.note}</div>}
      <div className="kv">
        <div>
          <span>Visits</span>
          <span className="num">{r.visits}</span>
        </div>
        <div>
          <span>Spent</span>
          <span className="num">{money(r.spent, { currency, locale })}</span>
        </div>
        <div>
          <span>Last here</span>
          <span>{r.last ? new Date(r.last).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) : "Not yet"}</span>
        </div>
      </div>
      {history.length > 0 && (
        <div className="section">
          <h2 className="h2">Lately</h2>
          <div className="kv">
            {history.map((o) => (
              <div key={o.id}>
                <span>
                  {new Date(o.createdAt).toLocaleDateString(o.pricing.locale, { day: "numeric", month: "short" })} · {orderLabel(o, tables)}
                  <span className="row-note">
                    {o.lines
                      .filter((l) => !l.voided)
                      .map((l) => l.name)
                      .slice(0, 4)
                      .join(", ")}
                  </span>
                </span>
                <span className="num">{money(computeTotals(o).total, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </About>
  );
}

function GuestModal({ guest, onClose, onSaved }: { guest: Guest; onClose: () => void; onSaved: () => void }) {
  const exists = usePos((s) => s.guests.some((g) => g.id === guest.id));
  const [g, setG] = useState(guest);

  function save() {
    const clash = usePos.getState().guests.find((x) => x.id !== g.id && g.phone.trim() && samePhone(x.phone, g.phone));
    if (clash) return toast(`${clash.name || "Another guest"} already has this number`);
    usePos.getState().saveGuest({ ...g, name: g.name.trim(), phone: g.phone.trim(), allergy: g.allergy.trim(), note: g.note.trim() }, guest);
    onSaved();
  }

  return (
    <Modal
      enter
      title={exists ? "Edit guest" : "New guest"}
      onClose={onClose}
      foot={
        <>
          {exists && (
            <HoldButton
              className="btn lg"
              title="Their past orders stay. Only the guest goes."
              onHold={() => {
                usePos.getState().deleteGuest(g.id);
                onClose();
                toast(`${g.name || "The guest"} was deleted. Their past orders stay.`);
              }}
            >
              Hold to delete
            </HoldButton>
          )}
          <button type="button" className="btn primary lg" disabled={!g.name.trim() && !g.phone.trim()} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form">
        <Field label="Name">
          <input className="input" autoFocus={!exists && typing()} value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} />
        </Field>
        <Field label="Phone">
          <input className="input" inputMode="tel" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} />
        </Field>
        <Field label="Allergies" className="full">
          <input className="input" value={g.allergy} onChange={(e) => setG({ ...g, allergy: e.target.value })} placeholder="Filled in on their next order" />
        </Field>
        <Field label="Note" className="full">
          <input className="input" value={g.note} onChange={(e) => setG({ ...g, note: e.target.value })} placeholder="Likes the window table" />
        </Field>
      </div>
    </Modal>
  );
}
