"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { downloadCsv } from "@/lib/csv";
import { filedDay, filedDays, useLink, type DayRef } from "@/lib/engine";
import { currencyExponent, money, toMinor } from "@/lib/money";
import { clock, orderLabel } from "@/lib/orders";
import { dayReport, dayShifts, type DayReport } from "@/lib/report";
import { useMe, useNow, useSession } from "@/lib/session";
import { computeTotals, lineGross, lineUnit } from "@/lib/totals";
import { usePos } from "@/lib/store";
import type { Day, Order, PayMethod, Settings } from "@/lib/types";
import { approve } from "./Approval";
import { openInbox } from "./Inbox";
import { printNode } from "./Print";
import { Modal, Seg, toast, useFmt } from "./ui";

const METHOD: Record<PayMethod, string> = { card: "Card", cash: "Cash", upi: "UPI", other: "Other" };

export default function Reports() {
  const days = usePos((s) => s.days);
  const currentDayId = usePos((s) => s.currentDayId);
  const orders = usePos((s) => s.orders);
  const venue = useLink((s) => s.venue);
  const [dayId, setDayId] = useState<string | null>(currentDayId ?? days[days.length - 1]?.id ?? null);
  const [older, setOlder] = useState<DayRef[]>([]);
  const [filed, setFiled] = useState<{ day: Day; orders: Order[] } | null>(null);

  // Days from more than two weeks of trading ago are kept online, and fetched when someone picks one.
  useEffect(() => {
    if (venue) filedDays().then(setOlder, () => {});
  }, [venue]);

  const live = filed ? null : (days.find((d) => d.id === dayId) ?? days.find((d) => d.id === currentDayId) ?? days[days.length - 1]);
  const day = filed?.day ?? live;

  if (!day) return <div className="page"><div className="empty">No trading days yet.</div></div>;
  const refs: DayRef[] = [...[...days].reverse(), ...older.filter((d) => !days.some((x) => x.id === d.id))];
  return (
    <DayView
      key={day.id}
      day={day}
      orders={filed?.orders ?? orders}
      days={refs}
      onPick={(id) => {
        if (days.some((d) => d.id === id)) {
          setFiled(null);
          setDayId(id);
          return;
        }
        filedDay(id).then(
          (f) => (f ? setFiled(f) : toast("That day could not be found")),
          (e: Error) => toast(e.message),
        );
      }}
    />
  );
}

function DayView({ day, orders, days, onPick }: { day: Day; orders: Order[]; days: DayRef[]; onPick: (id: string) => void }) {
  const staff = usePos((s) => s.staff);
  const categories = usePos((s) => s.categories);
  const settings = usePos((s) => s.settings);
  const shifts = usePos((s) => s.shifts);
  const tables = usePos((s) => s.tables);
  const me = useMe()!;
  const fmt = useFmt();
  const m = (n: number) => money(n, fmt);
  const now = useNow(60_000);
  const r = useMemo(() => dayReport(day, orders, staff, categories), [day, orders, staff, categories]);
  const hours = useMemo(() => dayShifts(day, shifts, staff, now), [day, shifts, staff, now]);
  const labour = hours.reduce((s, h) => s + h.cost, 0);
  const [modal, setModal] = useState<null | "cash" | "close" | "export">(null);

  function exportOrders() {
    const rows: (string | number)[][] = [["Order", "Opened", "Closed", "Status", "Type", "Where", "Server", "Item", "Options", "Qty", "Unit price", "Line total", "Void or free", "Order total", "Payment"]];
    const dp = currencyExponent(settings.currency);
    const exp = 10 ** dp;
    for (const o of orders.filter((x) => x.dayId === day.id && x.lines.length)) {
      const t = computeTotals(o);
      const pay = [...new Set(o.payments.map((p) => METHOD[p.method]))].join(" + ");
      for (const l of o.lines) {
        rows.push([
          o.number,
          new Date(o.createdAt).toLocaleString(settings.locale),
          o.closedAt ? new Date(o.closedAt).toLocaleString(settings.locale) : "",
          o.status,
          o.type,
          orderLabel(o, tables),
          staff.find((s) => s.id === o.staffId)?.name ?? "",
          l.name,
          l.mods.map((x) => x.name).join("; "),
          l.qty,
          (lineUnit(l) / exp).toFixed(dp),
          (lineGross(l) / exp).toFixed(dp),
          l.voided ? `void: ${l.voided.reason}` : l.comp ? `free: ${l.comp.reason}` : "",
          (t.total / exp).toFixed(dp),
          pay,
        ]);
      }
    }
    downloadCsv(`orders-day-${day.number}.csv`, rows);
  }

  function exportHours() {
    const dp = currencyExponent(settings.currency);
    const exp = 10 ** dp;
    const rows: (string | number)[][] = [["Name", "Clocked in", "Clocked out", "Hours", "Cost"]];
    for (const h of hours) {
      rows.push([h.name, new Date(h.start).toLocaleString(settings.locale), h.end ? new Date(h.end).toLocaleString(settings.locale) : "still in", h.hours.toFixed(2), (h.cost / exp).toFixed(dp)]);
    }
    downloadCsv(`hours-day-${day.number}.csv`, rows);
  }
  const live = !day.closedAt;
  const openId = usePos((s) => s.currentDayId);
  const who = (id: string | null) => staff.find((s) => s.id === id)?.name ?? "Former staff";
  const maxHour = Math.max(1, ...r.hours.map((h) => h.total));

  return (
    <div className="page">
      <div className="page-head">
        <div className="col" style={{ gap: 2 }}>
          <h1 className="h1">{live ? "Today" : `Day ${day.number}`}</h1>
          <div className="mute small">
            Opened {new Date(day.openedAt).toLocaleString(settings.locale, { weekday: "short", hour: "2-digit", minute: "2-digit" })} by {who(day.openedBy)}
            {day.closedAt ? ` · closed ${clock(day.closedAt, settings.locale)} by ${who(day.closedBy)}` : ""}
          </div>
        </div>
        <div className="row wrap">
          {days.length > 1 && (
            <select className="select" style={{ width: 190 }} value={day.id} onChange={(e) => onPick(e.target.value)}>
              {days.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id !== openId ? `Day ${d.number} · ${new Date(d.openedAt).toLocaleDateString(settings.locale)}` : "Today"}
                </option>
              ))}
            </select>
          )}
          {live && (
            <button className="btn" onClick={() => setModal("cash")}>
              Cash in or out
            </button>
          )}
          <button className="btn" onClick={() => setModal("export")}>
            Export
          </button>
          <button className="btn" onClick={() => printNode(<ReportSlip r={r} day={day} settings={settings} />)}>
            {live ? "Print X report" : "Print Z report"}
          </button>
          {live && (
            <button className="btn primary" onClick={() => setModal("close")}>
              Close day
            </button>
          )}
        </div>
      </div>

      <div className="stats">
        <Stat label="Net sales" value={m(r.net)} />
        <Stat label="Orders" value={String(r.orders)} />
        <Stat label="Average order" value={m(r.orders ? Math.round(r.total / r.orders) : 0)} />
        <Stat label="Guests seated" value={String(r.guests)} />
        <Stat label="Tips and service" value={m(r.tips + r.service)} />
        {labour > 0 && <Stat label={`Staff cost${r.net > 0 ? ` · ${Math.round((labour / r.net) * 100)}% of sales` : ""}`} value={m(labour)} />}
      </div>

      {r.open.length > 0 && live && (
        <div className="note" style={{ marginBottom: 24 }}>
          {r.open.length} open {r.open.length === 1 ? "order is" : "orders are"} not in these figures yet.
        </div>
      )}

      <div className="cols">
        <section className="section">
          <h2 className="h2">Sales</h2>
          <div className="kv">
            <Row k="Gross sales" v={m(r.gross)} />
            <Row k="Discounts" v={`-${m(r.discounts)}`} sub />
            <Row k={`Net sales, without ${settings.taxLabel}`} v={m(r.net)} />
            {r.service > 0 && <Row k={settings.serviceLabel} v={m(r.service)} />}
            {r.taxByRate.map((t) => (
              <Row key={t.rate} k={`${settings.taxLabel} ${t.rate}%`} v={m(t.tax)} />
            ))}
            {r.rounding !== 0 && <Row k="Rounding" v={m(r.rounding)} sub />}
            <Row k="Billed" v={m(r.total)} total />
            <Row k="Tips" v={m(r.tips)} />
            <Row k="Refunds" v={`-${m(r.refunds)}`} />
            <Row k="Money taken" v={m(r.collected)} total />
          </div>
          <div className="kv">
            <Row k="Comps, at menu price" v={m(r.comps)} sub />
            <Row k="Voids, at menu price" v={m(r.voids)} sub />
          </div>
        </section>

        <section className="section">
          <h2 className="h2">Payments</h2>
          <div className="kv">
            {r.byMethod.length === 0 && <div className="sub"><span>No payments yet</span><span /></div>}
            {r.byMethod.map((p) => (
              <Row key={p.method} k={`${METHOD[p.method]} · ${p.count}`} v={m(p.amount - p.refunds)} />
            ))}
          </div>
          <h2 className="h2" style={{ marginTop: 12 }}>Cash drawer</h2>
          <div className="kv">
            <Row k="Opening float" v={m(r.cash.float)} />
            <Row k="Cash taken" v={m(r.cash.sales)} />
            {r.cash.refunds > 0 && <Row k="Cash refunds" v={`-${m(r.cash.refunds)}`} />}
            {r.cash.ins > 0 && <Row k="Paid in" v={m(r.cash.ins)} />}
            {r.cash.outs > 0 && <Row k="Paid out" v={`-${m(r.cash.outs)}`} />}
            <Row k="Should be in the drawer" v={m(r.cash.expected)} total />
            {day.counted != null && (
              <>
                <Row k="Counted" v={m(day.counted)} />
                <Row k="Over or short" v={m(day.counted - r.cash.expected)} total />
              </>
            )}
          </div>
          {day.cashMoves.length > 0 && (
            <div className="kv">
              {day.cashMoves.map((c) => (
                <Row key={c.id} sub k={`${clock(c.at, settings.locale)} · ${c.kind === "in" ? "In" : "Out"} · ${c.reason} · ${who(c.by)}`} v={`${c.kind === "out" ? "-" : ""}${m(c.amount)}`} />
              ))}
            </div>
          )}
        </section>

        <section className="section">
          <h2 className="h2">Best sellers</h2>
          <table className="data">
            <thead>
              <tr>
                <th>Item</th>
                <th className="right">Sold</th>
                <th className="right">Sales</th>
              </tr>
            </thead>
            <tbody>
              {r.items.slice(0, 10).map((i) => (
                <tr key={i.name}>
                  <td>{i.name}</td>
                  <td className="right num">{i.qty}</td>
                  <td className="right num">{m(i.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="section">
          <h2 className="h2">By hour</h2>
          <div className="bars">
            {r.hours.length === 0 && <div className="faint">No sales yet</div>}
            {r.hours.map((h) => (
              <div key={h.hour} className="barrow">
                <span className="num mute">{String(h.hour).padStart(2, "0")}:00</span>
                <div className="bartrack">
                  <div className="barfill" style={{ width: `${(h.total / maxHour) * 100}%` }} />
                </div>
                <span className="num right">{m(h.total)}</span>
              </div>
            ))}
          </div>
          <h2 className="h2" style={{ marginTop: 12 }}>By category</h2>
          <div className="kv">
            {r.categories.map((c) => (
              <Row key={c.name} k={c.name} v={m(c.revenue)} />
            ))}
          </div>
        </section>

        <section className="section">
          <h2 className="h2">Staff</h2>
          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th className="right">Orders</th>
                <th className="right">Sales</th>
                <th className="right">Tips</th>
                <th className="right">Service</th>
              </tr>
            </thead>
            <tbody>
              {r.staff.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td className="right num">{s.orders}</td>
                  <td className="right num">{m(s.sales)}</td>
                  <td className="right num">{m(s.tips)}</td>
                  <td className="right num">{m(s.service)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {settings.region === "GB" && (
            <div className="faint small">Tips and service charge are owed to staff in full. Keep these records for 3 years.</div>
          )}
          <h2 className="h2" style={{ marginTop: 12 }}>Hours</h2>
          {hours.length === 0 ? (
            <div className="faint small">Nobody clocked in. Staff clock in from the PIN screen.</div>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>In</th>
                  <th>Out</th>
                  <th className="right">Hours</th>
                  <th className="right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {hours.map((h, i) => (
                  <tr key={i}>
                    <td>{h.name}</td>
                    <td className="num mute">{clock(h.start, settings.locale)}</td>
                    <td className="num mute">{h.end ? clock(h.end, settings.locale) : "still in"}</td>
                    <td className="right num">{h.hours.toFixed(1)}</td>
                    <td className="right num">{h.cost ? m(h.cost) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="section" style={{ gridColumn: "1 / -1" }}>
          <h2 className="h2">Voids, comps, discounts and refunds</h2>
          {r.exceptions.length === 0 ? (
            <div className="faint">None today.</div>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Type</th>
                  <th>Order</th>
                  <th>What</th>
                  <th>Reason</th>
                  <th>By</th>
                  <th>Approved</th>
                  <th className="right">Value</th>
                </tr>
              </thead>
              <tbody>
                {r.exceptions.map((e, i) => (
                  <tr key={i}>
                    <td className="num mute">{clock(e.at, settings.locale)}</td>
                    <td>{e.kind}</td>
                    <td className="num">#{e.orderNumber}</td>
                    <td>{e.what}</td>
                    <td className="mute">{e.reason}</td>
                    <td>{e.by}</td>
                    <td className="mute">{e.approvedBy || "-"}</td>
                    <td className="right num">{m(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {modal === "cash" && <CashMoveModal onClose={() => setModal(null)} />}
      {modal === "export" && (
        <Modal title="Export" sub="CSV files open in Excel, Numbers and Google Sheets" onClose={() => setModal(null)}>
          <button className="btn lg" onClick={() => { exportOrders(); setModal(null); }}>
            Orders and items
          </button>
          <button className="btn lg" onClick={() => { exportHours(); setModal(null); }}>
            Staff hours
          </button>
        </Modal>
      )}
      {modal === "close" && (
        <CloseDayModal
          r={r}
          onClose={() => setModal(null)}
          onConfirm={async (counted) => {
            const ok = await approve({ title: "Close the day", detail: "This ends trading and prints the Z report.", reasons: [], needManager: true, me });
            if (!ok) return;
            usePos.getState().closeDay(counted, me.id);
            setModal(null);
            const closed = usePos.getState().days.find((d) => d.id === day.id)!;
            printNode(<ReportSlip r={r} day={closed} settings={settings} />);
            toast("Day closed");
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="big num">{value}</div>
    </div>
  );
}

function Row({ k, v, sub, total }: { k: string; v: string; sub?: boolean; total?: boolean }) {
  return (
    <div className={total ? "total" : sub ? "sub" : ""}>
      <span>{k}</span>
      <span className="num">{v}</span>
    </div>
  );
}

function CashMoveModal({ onClose }: { onClose: () => void }) {
  const me = useMe()!;
  const fmt = useFmt();
  const [kind, setKind] = useState<"in" | "out">("out");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const amount = toMinor(value, fmt.currency) ?? 0;

  async function save() {
    const ok = await approve({ title: kind === "out" ? "Take cash out" : "Put cash in", detail: money(amount, fmt), reasons: [], needManager: kind === "out", me });
    if (!ok) return;
    usePos.getState().cashMove(kind, amount, reason.trim(), me.id, ok.approvedBy);
    toast(kind === "out" ? "Paid out" : "Paid in");
    onClose();
  }

  return (
    <Modal title="Cash in or out" sub="For petty cash, change top-ups and deliveries paid from the till" onClose={onClose}>
      <Seg block value={kind} onChange={setKind} options={[{ value: "out", label: "Pay out" }, { value: "in", label: "Pay in" }]} />
      <input className="input num" inputMode="decimal" placeholder="Amount" autoFocus value={value} onChange={(e) => setValue(e.target.value)} style={{ height: 48, fontSize: 18 }} />
      <input className="input" placeholder="What for" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button className="btn primary lg" disabled={amount <= 0 || !reason.trim()} onClick={() => void save()}>
        {kind === "out" ? "Pay out" : "Pay in"} {amount > 0 ? money(amount, fmt) : ""}
      </button>
    </Modal>
  );
}

function CloseDayModal({ r, onClose, onConfirm }: { r: DayReport; onClose: () => void; onConfirm: (counted: number) => void }) {
  const fmt = useFmt();
  const tables = usePos((s) => s.tables);
  const router = useRouter();
  const fromGuests = usePos((s) => s.guestOrders.filter((g) => g.status === "waiting").length);
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const counted = toMinor(value, fmt.currency);
  const m = (n: number) => money(n, fmt);

  if (fromGuests > 0) {
    return (
      <Modal title="Guests are waiting" onClose={onClose}>
        <div>There {fromGuests === 1 ? "is 1 order" : `are ${fromGuests} orders`} from guests&apos; phones that nobody has answered.</div>
        <button
          className="btn primary lg"
          onClick={() => {
            onClose();
            openInbox();
          }}
        >
          See them
        </button>
      </Modal>
    );
  }

  if (r.open.length > 0) {
    return (
      <Modal title="Settle open orders first" onClose={onClose}>
        <div className="mute">These orders are still open. Take payment or void them before closing the day. Tap one to open it.</div>
        <div className="col" style={{ gap: 6 }}>
          {r.open.map((o) => (
            <button
              key={o.id}
              className="btn"
              style={{ justifyContent: "space-between" }}
              onClick={() => {
                useSession.getState().setOrder(o.id);
                router.push("/order");
              }}
            >
              <span>#{o.number} · {orderLabel(o, tables)}</span>
              <span className="num">{m(computeTotals(o).balance)}</span>
            </button>
          ))}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Close the day" sub="Count the drawer before you see what it should hold" onClose={onClose}>
      <label className="field">
        <span className="label">Cash counted in the drawer</span>
        <input className="input num" inputMode="decimal" autoFocus value={value} onChange={(e) => { setValue(e.target.value); setShown(false); }} style={{ height: 52, fontSize: 20 }} />
      </label>
      {shown && counted != null && (
        <div className="kv">
          <Row k="Should be" v={m(r.cash.expected)} />
          <Row k="Counted" v={m(counted)} />
          <Row k={counted - r.cash.expected >= 0 ? "Over" : "Short"} v={m(Math.abs(counted - r.cash.expected))} total />
        </div>
      )}
      {!shown ? (
        <button className="btn primary lg" disabled={counted == null} onClick={() => setShown(true)}>
          Check the count
        </button>
      ) : (
        <button className="btn primary lg" onClick={() => counted != null && onConfirm(counted)}>
          Close day and print Z report
        </button>
      )}
    </Modal>
  );
}

/** X report while trading, Z report once the day is closed. */
function ReportSlip({ r, day, settings }: { r: DayReport; day: Day; settings: Settings }) {
  const fmt = { currency: settings.currency, locale: settings.locale };
  const a = (n: number) => money(n, fmt);
  const line = (k: string, v: string, b = false) => (
    <div className={`r${b ? " b" : ""}`} key={k}>
      <span>{k}</span>
      <span>{v}</span>
    </div>
  );
  return (
    <div className="receipt">
      <h3>{settings.businessName}</h3>
      <div className="c b">{day.closedAt ? `Z report · day ${day.number}` : "X report · not closed"}</div>
      <div className="c">{new Date().toLocaleString(settings.locale)}</div>
      <hr />
      {line("Orders", String(r.orders))}
      {line("Gross sales", a(r.gross))}
      {line("Discounts", `-${a(r.discounts)}`)}
      {line("Net sales", a(r.net), true)}
      {r.service > 0 && line(settings.serviceLabel, a(r.service))}
      {r.taxByRate.map((t) => line(`${settings.taxLabel} ${t.rate}%`, a(t.tax)))}
      {line("Billed", a(r.total), true)}
      {line("Tips", a(r.tips))}
      {line("Refunds", `-${a(r.refunds)}`)}
      {line("Money taken", a(r.collected), true)}
      <hr />
      {r.byMethod.map((p) => line(`${METHOD[p.method]} (${p.count})`, a(p.amount - p.refunds)))}
      <hr />
      {line("Float", a(r.cash.float))}
      {line("Cash taken", a(r.cash.sales))}
      {line("Paid in", a(r.cash.ins))}
      {line("Paid out", `-${a(r.cash.outs)}`)}
      {line("Cash refunds", `-${a(r.cash.refunds)}`)}
      {line("Expected", a(r.cash.expected), true)}
      {day.counted != null && line("Counted", a(day.counted))}
      {day.counted != null && line("Over/short", a(day.counted - r.cash.expected), true)}
      <hr />
      {line("Comps", a(r.comps))}
      {line("Voids", a(r.voids))}
    </div>
  );
}
