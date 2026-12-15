"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { money, toMajorInput, toMinor } from "@/lib/money";
import { now } from "@/lib/clock";
import { clock, orderLabel, samePhone, uid } from "@/lib/orders";
import { BY_GUEST } from "@/lib/rules";
import { useMe, useSession } from "@/lib/session";
import { usePos } from "@/lib/store";
import { computeTotals, lineGross } from "@/lib/totals";
import type { Guest, Order, PayMethod } from "@/lib/types";
import { approve } from "./Approval";
import { printNode, Receipt } from "./Print";
import { Modal, Seg, toast } from "./ui";

type Filter = "open" | "paid" | "void" | "all";
const METHOD: Record<PayMethod, string> = { card: "Card", cash: "Cash", upi: "UPI", other: "Other" };

export default function OrdersList() {
  const [tab, setTab] = useState<"orders" | "guests">("orders");
  return tab === "orders" ? <OrdersView tabs={<Tabs tab={tab} setTab={setTab} />} /> : <GuestsView tabs={<Tabs tab={tab} setTab={setTab} />} />;
}

function Tabs({ tab, setTab }: { tab: "orders" | "guests"; setTab: (t: "orders" | "guests") => void }) {
  return <Seg value={tab} onChange={setTab} options={[{ value: "orders", label: "Orders" }, { value: "guests", label: "Guests" }]} />;
}

function GuestsView({ tabs }: { tabs: React.ReactNode }) {
  const guests = usePos((s) => s.guests);
  const orders = usePos((s) => s.orders);
  const locale = usePos((s) => s.settings.locale);
  const currency = usePos((s) => s.settings.currency);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<Guest | null>(null);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    return guests
      .filter((g) => !term || g.name.toLowerCase().includes(term) || (digits.length >= 3 && g.phone.replace(/\D/g, "").includes(digits)))
      .map((g) => {
        const mine = orders.filter((o) => o.guestId === g.id && o.status === "paid");
        const spent = mine.reduce((s, o) => s + computeTotals(o).total, g.past?.spent ?? 0);
        const last = mine.reduce((m, o) => Math.max(m, o.closedAt ?? o.createdAt), g.past?.last ?? 0);
        return { g, visits: mine.length + (g.past?.visits ?? 0), spent, last };
      })
      .sort((a, b) => b.last - a.last || a.g.name.localeCompare(b.g.name));
  }, [guests, orders, q]);

  return (
    <div className="page">
      <div className="page-head">
        {tabs}
        <div className="row wrap">
          <input className="input" placeholder="Name or phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
          <button className="btn primary" onClick={() => setEdit({ id: uid(), name: "", phone: "", allergy: "", note: "", createdAt: now() })}>
            Add guest
          </button>
        </div>
      </div>
      <div className="mute small" style={{ marginBottom: 12 }}>
        Guests are added when you take a phone number on an order or a booking.
      </div>
      {rows.length === 0 ? (
        <div className="empty">No guests yet.</div>
      ) : (
        <div className="scroll-x">
          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th className="right">Visits</th>
                <th className="right">Spent</th>
                <th>Last visit</th>
                <th>Allergy</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ g, visits, spent, last }) => (
                <tr key={g.id} className="click" onClick={() => setEdit(g)}>
                  <td>{g.name || <span className="faint">No name</span>}</td>
                  <td className="num mute">{g.phone}</td>
                  <td className="right num">{visits}</td>
                  <td className="right num">{money(spent, { currency, locale })}</td>
                  <td className="mute">{last ? new Date(last).toLocaleDateString(locale) : "-"}</td>
                  <td>{g.allergy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <GuestModal guest={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function GuestModal({ guest, onClose }: { guest: Guest; onClose: () => void }) {
  const exists = usePos((s) => s.guests.some((g) => g.id === guest.id));
  const orders = usePos((s) => s.orders);
  const tables = usePos((s) => s.tables);
  const me = useMe()!;
  const [g, setG] = useState(guest);
  const history = orders.filter((o) => o.guestId === guest.id && o.lines.length).sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
  return (
    <Modal title={exists ? g.name || "Guest" : "New guest"} onClose={onClose}>
      <div className="form" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <label className="field">
          <span className="label">Name</span>
          <input className="input" value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">Phone</span>
          <input className="input" inputMode="tel" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} />
        </label>
        <label className="field full">
          <span className="label">Allergies</span>
          <input className="input" value={g.allergy} onChange={(e) => setG({ ...g, allergy: e.target.value })} placeholder="Filled in on their next order" />
        </label>
        <label className="field full">
          <span className="label">Note</span>
          <input className="input" value={g.note} onChange={(e) => setG({ ...g, note: e.target.value })} placeholder="Likes the window table" />
        </label>
      </div>
      {history.length > 0 && (
        <div className="kv">
          {history.map((o) => (
            <div key={o.id} className="sub">
              <span>
                {new Date(o.createdAt).toLocaleDateString(o.pricing.locale)} · {orderLabel(o, tables)} · {o.lines.filter((l) => !l.voided).map((l) => l.name).slice(0, 3).join(", ")}
              </span>
              <span className="num">{money(computeTotals(o).total, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>
            </div>
          ))}
        </div>
      )}
      <div className="row">
        {exists && (
          <button
            className="btn"
            onClick={async () => {
              const ok = await approve({ title: `Delete ${g.name || "this guest"}?`, detail: "Their past orders stay; only the guest record goes.", reasons: [], needManager: false, confirm: true, okLabel: "Delete", me });
              if (!ok) return;
              usePos.getState().deleteGuest(g.id);
              onClose();
            }}
          >
            Delete
          </button>
        )}
        <button
          className="btn primary lg grow"
          disabled={!g.name.trim() && !g.phone.trim()}
          onClick={() => {
            const clash = usePos.getState().guests.find((x) => x.id !== g.id && g.phone.trim() && samePhone(x.phone, g.phone));
            if (clash) return toast(`${clash.name || "Another guest"} already has this number`);
            usePos.getState().saveGuest({ ...g, name: g.name.trim(), phone: g.phone.trim(), allergy: g.allergy.trim(), note: g.note.trim() }, guest);
            onClose();
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

function OrdersView({ tabs }: { tabs: React.ReactNode }) {
  const orders = usePos((s) => s.orders);
  const tables = usePos((s) => s.tables);
  const staff = usePos((s) => s.staff);
  const currentDayId = usePos((s) => s.currentDayId);
  const locale = usePos((s) => s.settings.locale);
  const [filter, setFilter] = useState<Filter>("all");
  const [today, setToday] = useState(true);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const list = useMemo(() => {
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
  }, [orders, tables, filter, today, q, currentDayId]);

  const selected = orders.find((o) => o.id === openId) ?? null;

  return (
    <div className="page">
      <div className="page-head">
        {tabs}
        <div className="row wrap">
          <input className="input" placeholder="Number, name, table, phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
          <Seg<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "open", label: "Open" },
              { value: "paid", label: "Paid" },
              { value: "void", label: "Void" },
            ]}
          />
          <Seg<string> value={today ? "today" : "every"} onChange={(v) => setToday(v === "today")} options={[{ value: "today", label: "Today" }, { value: "every", label: "All days" }]} />
        </div>
      </div>

      {list.length === 0 ? (
        <div className="empty">No orders here.</div>
      ) : (
        <div className="scroll-x">
        <table className="data">
          <thead>
            <tr>
              <th>#</th>
              <th>Time</th>
              <th>Where</th>
              <th>Server</th>
              <th className="right">Items</th>
              <th className="right">Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {list.map((o) => {
              const t = computeTotals(o);
              const items = o.lines.filter((l) => !l.voided).reduce((s, l) => s + l.qty, 0);
              return (
                <tr key={o.id} className="click" onClick={() => setOpenId(o.id)}>
                  <td className="num">{o.number}</td>
                  <td className="num mute">{clock(o.createdAt, locale)}</td>
                  <td>{orderLabel(o, tables)}</td>
                  <td className="mute">{o.staffId === BY_GUEST ? "Guest's phone" : staff.find((s) => s.id === o.staffId)?.name}</td>
                  <td className="right num">{items}</td>
                  <td className="right num">{money(t.total, { currency: o.pricing.currency, locale: o.pricing.locale })}</td>
                  <td>
                    <StatusTag o={o} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}

      {selected && <OrderDetail order={selected} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function StatusTag({ o }: { o: Order }) {
  if (o.status === "open") return <span className="tag inv">Open</span>;
  if (o.status === "void") return <span className="tag">Void</span>;
  const methods = [...new Set(o.payments.map((p) => METHOD[p.method]))].join(" + ");
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className="tag">Paid</span>
      <span className="mute small">{methods}</span>
      {o.refunds.length > 0 && <span className="tag">Refunded</span>}
    </span>
  );
}

function OrderDetail({ order, onClose }: { order: Order; onClose: () => void }) {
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

  return (
    <Modal title={`${orderLabel(order, tables)} · #${order.number}`} sub={`${new Date(order.createdAt).toLocaleString(fmt.locale)} · ${who(order.staffId)}`} onClose={onClose} wide>
      {order.allergy && <div className="alert">Allergy: {order.allergy}</div>}
      <div className="kv">
        {order.lines.map((l) => (
          <div key={l.id} className={l.voided ? "sub" : ""}>
            <span>
              <span className="num">{l.qty}</span> {l.voided ? <s>{l.name}</s> : l.name}
              {l.mods.length > 0 && <span className="mute small"> · {l.mods.map((x) => x.name).join(", ")}</span>}
              {l.voided && <span className="mute small"> · void: {l.voided.reason}</span>}
              {l.comp && <span className="mute small"> · free: {l.comp.reason}</span>}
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
            <span>{order.pricing.taxInclusive ? "incl. " : ""}{order.pricing.taxLabel} {r.rate}%</span>
            <span className="num">{m(r.tax)}</span>
          </div>
        ))}
        <div className="total">
          <span>Total</span>
          <span className="num">{m(t.total)}</span>
        </div>
        {order.payments.map((p) => (
          <div key={p.id} className="sub">
            <span>{METHOD[p.method]} · {clock(p.at, fmt.locale)} · {who(p.by)}{p.tip ? ` · tip ${m(p.tip)}` : ""}</span>
            <span className="num">{m(p.amount + p.tip)}</span>
          </div>
        ))}
        {order.refunds.map((r) => (
          <div key={r.id} className="sub">
            <span>Refund · {METHOD[r.method]} · {r.reason} · approved by {who(r.approvedBy)}</span>
            <span className="num">-{m(r.amount)}</span>
          </div>
        ))}
        {order.status === "paid" && t.balance < 0 && (
          <div className="total">
            <span>Paid too much. Give this back with Refund.</span>
            <span className="num">{m(-t.balance)}</span>
          </div>
        )}
        {order.voidInfo && (
          <div className="sub">
            <span>Voided · {order.voidInfo.reason} · approved by {who(order.voidInfo.approvedBy)}</span>
            <span />
          </div>
        )}
      </div>
      <div className="row wrap">
        {order.status === "open" && (
          <button
            className="btn primary"
            onClick={() => {
              setOrder(order.id);
              router.push("/order");
            }}
          >
            Open on the till
          </button>
        )}
        <button className="btn" onClick={() => printNode(<Receipt order={order} />)}>
          {order.status === "paid" ? "Print receipt" : "Print bill"}
        </button>
        {order.status === "paid" && refundable > 0 && (
          <button
            className="btn"
            onClick={() => {
              if (!usePos.getState().currentDayId) return toast("Start the day on the Order screen first. A refund belongs to the day it is given.");
              setRefunding(true);
            }}
          >
            Refund
          </button>
        )}
      </div>
      {refunding && (
        <RefundModal
          order={order}
          max={refundable}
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
    </Modal>
  );
}

function RefundModal(props: {
  order: Order;
  max: number;
  onClose: () => void;
  onDone: (amount: number, method: PayMethod, reason: string) => void;
}) {
  const currency = props.order.pricing.currency;
  const over = -computeTotals(props.order).balance;
  const [value, setValue] = useState(toMajorInput(over > 0 ? Math.min(over, props.max) : props.max, currency));
  const [method, setMethod] = useState<PayMethod>(props.order.payments[0]?.method ?? "card");
  const [reason, setReason] = useState(over > 0 ? "Overcharged" : "Quality issue");
  const amount = toMinor(value, currency) ?? 0;
  const fmt = { currency, locale: props.order.pricing.locale };
  return (
    <Modal title="Refund" sub={`Up to ${money(props.max, fmt)}`} onClose={props.onClose}>
      <input className="input num" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} style={{ height: 48, fontSize: 18 }} />
      <Seg<PayMethod> block value={method} onChange={setMethod} options={[...new Set(props.order.payments.map((p) => p.method))].map((x) => ({ value: x, label: METHOD[x] }))} />
      <div className="choices">
        {["Quality issue", "Wrong order", "Overcharged", "Guest complaint", "Other"].map((r) => (
          <button key={r} type="button" className={`choice${reason === r ? " on" : ""}`} onClick={() => setReason(r)}>
            {r}
          </button>
        ))}
      </div>
      <button className="btn primary lg" disabled={amount <= 0 || amount > props.max} onClick={() => props.onDone(amount, method, reason)}>
        Refund {money(amount, fmt)}
      </button>
    </Modal>
  );
}
