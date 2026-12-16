"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { hhmm, now as timeNow, timeOn } from "@/lib/clock";
import { downloadCsv } from "@/lib/csv";
import { filedDay, filedDays, useLink, type DayRef } from "@/lib/engine";
import { currencyExponent, money, toMinor } from "@/lib/money";
import { clock, orderLabel, plural } from "@/lib/orders";
import { dayReport, dayShifts, staffName, type DayReport, type Exception, type HoursRow } from "@/lib/report";
import { useMe, useNow, useSession } from "@/lib/session";
import { computeTotals, lineGross, lineUnit } from "@/lib/totals";
import { usePos } from "@/lib/store";
import type { Day, Order, PayMethod, Settings } from "@/lib/types";
import { approve } from "./Approval";
import CashCount from "./CashCount";
import { openInbox } from "./Inbox";
import { printNode } from "./Print";
import { typing } from "./motion";
import { Field, HoldButton, Menu, Modal, Seg, toast, useFmt, useMoney } from "./ui";

const METHOD: Record<PayMethod, string> = { card: "Card", cash: "Cash", upi: "UPI", other: "Other" };
const WHAT: Record<Exception["kind"], string> = { Void: "Void", Comp: "Free", Discount: "Discount", Refund: "Refund", "Void order": "Whole order void" };

type Tab = "day" | "money" | "dishes" | "staff" | "voids";
const TABS: { value: Tab; label: string }[] = [
  { value: "day", label: "Overview" },
  { value: "money", label: "Money" },
  { value: "dishes", label: "Dishes" },
  { value: "staff", label: "Staff" },
  { value: "voids", label: "Voids" },
];

export default function Reports() {
  const days = usePos((s) => s.days);
  const currentDayId = usePos((s) => s.currentDayId);
  const orders = usePos((s) => s.orders);
  const venue = useLink((s) => s.venue);
  const [dayId, setDayId] = useState<string | null>(currentDayId ?? days[days.length - 1]?.id ?? null);
  const [older, setOlder] = useState<DayRef[]>([]);
  const [filed, setFiled] = useState<{ day: Day; orders: Order[] } | null>(null);
  const wanted = useRef<string | null>(null); // the day last picked, as an older one takes a moment to arrive
  // Kept here so that going from day to day stays on the same tab.
  const [tab, setTab] = useState<Tab>("day");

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
      tab={tab}
      onTab={setTab}
      onPick={(id) => {
        wanted.current = id;
        if (days.some((d) => d.id === id)) {
          setFiled(null);
          setDayId(id);
          return;
        }
        filedDay(id).then(
          (f) => {
            if (wanted.current !== id) return;
            if (f) setFiled(f);
            else toast("That day could not be found");
          },
          (e: Error) => toast(e.message),
        );
      }}
    />
  );
}

function DayView({ day, orders, days, tab, onTab, onPick }: { day: Day; orders: Order[]; days: DayRef[]; tab: Tab; onTab: (t: Tab) => void; onPick: (id: string) => void }) {
  const staff = usePos((s) => s.staff);
  const categories = usePos((s) => s.categories);
  const settings = usePos((s) => s.settings);
  const shifts = usePos((s) => s.shifts);
  const tables = usePos((s) => s.tables);
  const me = useMe()!;
  const now = useNow(60_000);
  const r = useMemo(() => dayReport(day, orders, staff, categories), [day, orders, staff, categories]);
  const trading = usePos((s) => s.days);
  const hours = useMemo(() => dayShifts(day, trading, shifts, staff, now), [day, trading, shifts, staff, now]);
  const [modal, setModal] = useState<null | "cash" | "close">(null);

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
          staffName(o.staffId, staff),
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
  const date = (at: number, o: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString(settings.locale, o);
  const dayName = (d: DayRef) => {
    const on = date(d.openedAt, { weekday: "short", day: "numeric", month: "short" });
    // A place can open twice on one date.
    return days.some((x) => x.id !== d.id && date(x.openedAt, {}) === date(d.openedAt, {})) ? `${on} · day ${d.number}` : on;
  };

  return (
    <div className="page report">
      <div className="page-head">
        <div className="col tight">
          <h1 className="h1">{date(day.openedAt, { weekday: "long", day: "numeric", month: "long" })}</h1>
          <div className="mute small">
            {live ? "Opened" : `Day ${day.number} · opened`} {clock(day.openedAt, settings.locale)} by {who(day.openedBy)}
            {day.closedAt ? ` · closed ${clock(day.closedAt, settings.locale)} by ${who(day.closedBy)}` : ""}
          </div>
        </div>
        <div className="row wrap">
          {days.length > 1 && (
            <select className="select" aria-label="Day" value={day.id} onChange={(e) => onPick(e.target.value)}>
              {days.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id === openId ? "Today" : dayName(d)}
                </option>
              ))}
            </select>
          )}
          <Menu
            label="Export"
            items={[
              { label: "Print the report", note: live ? "The day so far, for the receipt printer" : "The Z report, for the receipt printer", run: () => printNode(<ReportSlip r={r} day={day} settings={settings} />) },
              { label: "Orders and items", note: "A file for Excel, Numbers or Google Sheets", run: exportOrders },
              { label: "Staff hours", note: "The same, for payroll", run: exportHours },
            ]}
          />
          {live && (
            <button type="button" className="btn primary" onClick={() => setModal("close")}>
              Close day
            </button>
          )}
        </div>
      </div>

      <div className="report-tabs">
        <Seg label="Part of the report" value={tab} onChange={onTab} options={TABS} />
      </div>

      {tab === "day" && <Overview r={r} hours={hours} live={live} onTab={onTab} />}
      {tab === "money" && <Money r={r} day={day} settings={settings} who={who} onCash={live ? () => setModal("cash") : undefined} />}
      {tab === "dishes" && <Dishes r={r} />}
      {tab === "staff" && <People r={r} hours={hours} settings={settings} inDay={(start) => dayShifts(day, trading, [{ id: "", staffId: "", start, end: null }], staff, now).length > 0} />}
      {tab === "voids" && <Voids r={r} settings={settings} />}

      {modal === "cash" && <CashMoveModal onClose={() => setModal(null)} />}
      {modal === "close" && (
        <CloseDayModal
          r={r}
          onClose={() => setModal(null)}
          onConfirm={(counted) => {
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

/** The one question an owner opens this page with: how did the day go? Everything else is a tab away. */
function Overview({ r, hours, live, onTab }: { r: DayReport; hours: HoursRow[]; live: boolean; onTab: (t: Tab) => void }) {
  const m = useMoney();
  const labour = hours.reduce((s, h) => s + h.cost, 0);
  const maxHour = Math.max(1, ...r.hours.map((h) => h.total));
  const left = r.open.reduce((s, o) => s + Math.max(0, computeTotals(o).balance), 0);
  return (
    <>
      <div className="hero">
        <div className="label">Money taken</div>
        <div className="hero-sum">{m(r.collected)}</div>
        <div className="mute">
          {r.orders === 0
            ? "No bills paid yet."
            : `${plural(r.orders, "order")}${r.guests ? `, ${plural(r.guests, "guest")} at tables` : ""}. The average bill was ${m(Math.round(r.total / r.orders))}.`}
        </div>
        {live && r.open.length > 0 && (
          <div className="mute">
            {plural(r.open.length, "more order")} still open, with {m(left)} to pay.
          </div>
        )}
      </div>

      {(r.orders > 0 || labour > 0) && (
        <div className="stats">
          {r.byMethod.map((p) => (
            <Stat key={p.method} label={METHOD[p.method]} value={m(p.amount - p.refunds)} />
          ))}
          <Stat label="Tips and service" value={m(r.tips + r.service)} />
          {labour > 0 && <Stat label={`Staff cost${r.net > 0 ? ` · ${Math.round((labour / r.net) * 100)}% of sales` : ""}`} value={m(labour)} />}
        </div>
      )}

      {r.orders > 0 && (
        <div className="cols">
          <Section title="Sales by hour">
            <div className="hours">
              {r.hours.map((h) => (
                <div key={h.hour} className="barrow" title={plural(h.orders, "order")}>
                  <span className="num mute">{String(h.hour).padStart(2, "0")}:00</span>
                  <div className="bartrack">
                    <div className="barfill" style={{ width: `${(h.total / maxHour) * 100}%` }} />
                  </div>
                  <span className="num right">{m(h.total)}</span>
                </div>
              ))}
            </div>
          </Section>
          <Section title="Best sellers" action={<button type="button" className="btn ghost sm" onClick={() => onTab("dishes")}>All dishes</button>}>
            <div className="kv">
              {r.items.slice(0, 5).map((i) => (
                <Row key={i.name} k={`${i.qty} × ${i.name}`} v={m(i.revenue)} />
              ))}
            </div>
          </Section>
        </div>
      )}
    </>
  );
}

/** Each list adds up from top to bottom, and leaves out whatever did not happen that day. */
function Money({ r, day, settings, who, onCash }: { r: DayReport; day: Day; settings: Settings; who: (id: string | null) => string; onCash?: () => void }) {
  const m = useMoney();
  const off = (n: number) => `-${m(n)}`;
  return (
    <div className="cols">
      <Section title="Money taken">
        <div className="kv">
          <Row k="Sales at menu prices" v={m(r.gross)} />
          {r.discounts > 0 && <Row k="Discounts" v={off(r.discounts)} />}
          {r.service > 0 && <Row k={settings.serviceLabel} v={m(r.service)} />}
          {r.taxAdded > 0 && <Row k={settings.taxLabel} v={m(r.taxAdded)} />}
          {r.rounding !== 0 && <Row k="Rounding" v={m(r.rounding)} />}
          {r.tips > 0 && <Row k="Tips" v={m(r.tips)} />}
          {r.overpaid !== 0 && <Row k="Paid over the bill" v={m(r.overpaid)} />}
          {r.refunds > 0 && <Row k="Refunds" v={off(r.refunds)} />}
          <Row k="Money taken" v={m(r.collected)} total />
        </div>
      </Section>

      <Section title="How people paid">
        <div className="kv">
          {r.byMethod.length === 0 && <div className="sub"><span>No payments yet</span><span /></div>}
          {r.byMethod.map((p) => (
            <Row key={p.method} k={`${METHOD[p.method]} · ${plural(p.count, "payment")}`} v={m(p.amount - p.refunds)} />
          ))}
        </div>
      </Section>

      <Section title={`${settings.taxLabel}, for your accountant`}>
        <div className="kv">
          <Row k={`Net sales, without ${settings.taxLabel}`} v={m(r.net)} />
          {r.taxByRate.map((t) => (
            <Row key={t.rate} k={`${settings.taxLabel} ${t.rate}%`} v={m(t.tax)} />
          ))}
          {r.service > 0 && <Row k={settings.serviceLabel} v={m(r.service)} />}
          {r.rounding !== 0 && <Row k="Rounding" v={m(r.rounding)} />}
          <Row k="Billed, before tips and refunds" v={m(r.total)} total />
        </div>
      </Section>

      <Section title="Cash drawer" action={onCash && <button type="button" className="btn sm" onClick={onCash}>Cash in or out</button>}>
        <div className="kv">
          <Row k="Opening float" v={m(r.cash.float)} />
          <Row k="Cash taken" v={m(r.cash.sales)} />
          {r.cash.refunds > 0 && <Row k="Cash refunds" v={off(r.cash.refunds)} />}
          {day.cashMoves.map((c) => (
            <Row key={c.id} k={`${c.kind === "in" ? "Paid in" : "Paid out"}: ${c.reason}`} note={`${clock(c.at, settings.locale)} · ${who(c.by)}`} v={c.kind === "out" ? off(c.amount) : m(c.amount)} />
          ))}
          <Row k="Should be in the drawer" v={m(r.cash.expected)} total />
          {day.counted != null && (
            <>
              <Row k="Counted" v={m(day.counted)} />
              <Row k={day.counted === r.cash.expected ? "Exactly right" : day.counted > r.cash.expected ? "Over" : "Short"} v={m(Math.abs(day.counted - r.cash.expected))} total />
            </>
          )}
        </div>
      </Section>
    </div>
  );
}

function Dishes({ r }: { r: DayReport }) {
  const m = useMoney();
  if (r.items.length === 0) return <div className="empty">Nothing sold yet.</div>;
  return (
    <div className="cols">
      <Section title="Every dish sold">
        <table className="data">
          <thead>
            <tr>
              <th>Dish</th>
              <th className="right">Sold</th>
              <th className="right">Sales</th>
            </tr>
          </thead>
          <tbody>
            {r.items.map((i) => (
              <tr key={i.name}>
                <td>{i.name}</td>
                <td className="right num">{i.qty}</td>
                <td className="right num">{m(i.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="By category">
        <div className="kv">
          {r.categories.map((c) => (
            <Row key={c.name} k={c.name} v={m(c.revenue)} />
          ))}
        </div>
      </Section>
    </div>
  );
}

function People({ r, hours, settings, inDay }: { r: DayReport; hours: HoursRow[]; settings: Settings; inDay: (start: number) => boolean }) {
  const m = useMoney();
  const service = r.service > 0;
  const worked = hours.reduce((s, h) => s + h.hours, 0);
  const cost = hours.reduce((s, h) => s + h.cost, 0);
  const [edit, setEdit] = useState<HoursRow | null>(null);
  return (
    <div className="cols">
      <Section title="Sales and tips">
        {r.staff.length === 0 ? (
          <div className="mute small">No bills paid yet.</div>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th className="right">Orders</th>
                <th className="right">Sales</th>
                <th className="right">Tips</th>
                {service && <th className="right">Service</th>}
              </tr>
            </thead>
            <tbody>
              {r.staff.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td className="right num">{s.orders}</td>
                  <td className="right num">{m(s.sales)}</td>
                  <td className="right num">{m(s.tips)}</td>
                  {service && <td className="right num">{m(s.service)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {settings.region === "GB" && <div className="mute small">By law, tips and service charge go to staff in full. Keep these records for 3 years.</div>}
      </Section>

      <Section title="Hours">
        {hours.length === 0 ? (
          <div className="mute small">Nobody clocked in. Staff clock in from the PIN screen.</div>
        ) : (
          <>
            <div className="list">
              {hours.map((h) => (
                <button key={h.id} type="button" className="list-row two" onClick={() => setEdit(h)}>
                  <span>
                    {h.name}
                    <span className="row-note">
                      {clock(h.start, settings.locale)} to {h.end ? clock(h.end, settings.locale) : "now"}
                    </span>
                  </span>
                  <span className="num">
                    {h.hours.toFixed(1)} h{h.cost ? ` · ${m(h.cost)}` : ""}
                  </span>
                </button>
              ))}
            </div>
            <div className="kv">
              <Row k="Total" v={`${worked.toFixed(1)} h${cost ? ` · ${m(cost)}` : ""}`} total />
            </div>
            <div className="mute small">Someone forgot to clock in or out? Tap them to put it right.</div>
          </>
        )}
      </Section>
      {edit && <ShiftModal row={edit} inDay={inDay} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ShiftModal({ row, inDay, onClose }: { row: HoursRow; inDay: (start: number) => boolean; onClose: () => void }) {
  const shift = usePos((s) => s.shifts.find((x) => x.id === row.id));
  const again = usePos((s) => s.shifts.some((x) => x.id !== row.id && x.staffId === shift?.staffId && x.end == null));
  const [from, setFrom] = useState(hhmm(row.start));
  const [to, setTo] = useState(row.end ? hhmm(row.end) : "");
  const start = timeOn(row.start, from);
  // Past midnight counts as the next day.
  const sameDay = start !== null && to ? timeOn(start, to) : null;
  const end = sameDay !== null && start !== null && sameDay <= start ? timeOn(start, to, 1) : sameDay;
  const wrong =
    start === null
      ? "Say when they clocked in"
      : start > timeNow() || (end !== null && end > timeNow())
        ? "That is still to come"
        : start !== row.start && !inDay(start)
          ? "That is too early to belong to this day"
          : end === null && again
            ? "They have clocked in again since, so say when this one ended"
            : "";
  return (
    <Modal
      enter
      title={row.name}
      sub={wrong || start === null ? "Hours worked" : `${(((end ?? timeNow()) - start) / 3600_000).toFixed(1)} hours`}
      onClose={onClose}
      foot={
        <>
          <HoldButton
            className="btn lg"
            onHold={() => {
              usePos.getState().deleteShift(row.id);
              toast(`${row.name}'s hours were deleted`);
              onClose();
            }}
          >
            Hold to delete
          </HoldButton>
          <button
            type="button"
            className="btn primary lg"
            disabled={!!wrong}
            onClick={() => {
              if (start === null) return;
              // Left alone, a time keeps its seconds.
              usePos.getState().saveShift(row.id, from === hhmm(row.start) ? row.start : start, row.end && to === hhmm(row.end) && from === hhmm(row.start) ? row.end : end);
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <div className="form">
        <Field label="Clocked in">
          <input className="input num" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Clocked out" hint={to ? undefined : "Still working"}>
          <input className="input num" type="time" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {wrong && <div className="note">{wrong}</div>}
    </Modal>
  );
}

function Voids({ r, settings }: { r: DayReport; settings: Settings }) {
  const m = useMoney();
  if (r.exceptions.length === 0) return <div className="empty">No voids, free dishes, discounts or refunds.</div>;
  return (
    <div className="cols">
      <Section title="In total">
        <div className="kv">
          <Row k="Voids" v={m(r.voids)} />
          <Row k="Given free" v={m(r.comps)} />
          <Row k="Discounts" v={m(r.discounts)} />
          <Row k="Refunds" v={m(r.refunds)} />
        </div>
      </Section>
      <Section title="One by one">
        <div className="kv">
          {r.exceptions.map((e, i) => (
            <Row
              key={i}
              k={e.kind === "Void order" || e.kind === "Refund" ? `${WHAT[e.kind]}: ${e.what.replace(/^Order /, "")}` : `${WHAT[e.kind]}: ${e.what}, #${e.orderNumber}`}
              note={`${e.reason} · ${clock(e.at, settings.locale)} · ${e.by}${e.approvedBy && e.approvedBy !== e.by ? `, approved by ${e.approvedBy}` : ""}`}
              v={m(e.amount)}
            />
          ))}
        </div>
      </Section>
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2 className="h2">{title}</h2>
        {action}
      </div>
      {children}
    </section>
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

function Row({ k, v, note, total }: { k: string; v: string; note?: string; total?: boolean }) {
  return (
    <div className={total ? "total" : ""}>
      <span>
        {k}
        {note && <span className="row-note">{note}</span>}
      </span>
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
    <Modal
      enter
      title="Cash in or out"
      sub="For petty cash, change top-ups and deliveries paid from the till"
      onClose={onClose}
      foot={
        <button type="button" className="btn primary lg" disabled={amount <= 0 || !reason.trim()} onClick={() => void save()}>
          {kind === "out" ? "Pay out" : "Pay in"} {amount > 0 ? money(amount, fmt) : ""}
        </button>
      }
    >
      <Seg block label="Which way" value={kind} onChange={setKind} options={[{ value: "out", label: "Pay out" }, { value: "in", label: "Pay in" }]} />
      <Field label="Amount">
        <input className="input num big" inputMode="decimal" autoFocus={typing()} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <Field label="What for">
        <input className="input" placeholder="Milk from the shop" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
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
  const typed = toMinor(value, fmt.currency);
  const counted = typed !== null && typed >= 0 ? typed : null;
  const m = (n: number) => money(n, fmt);

  if (fromGuests > 0) {
    return (
      <Modal
        title="Guests are waiting"
        onClose={onClose}
        foot={
          <button
            type="button"
            className="btn primary lg"
            onClick={() => {
              onClose();
              openInbox();
            }}
          >
            See them
          </button>
        }
      >
        <div>There {fromGuests === 1 ? "is 1 order" : `are ${fromGuests} orders`} from guests&apos; phones that nobody has answered.</div>
      </Modal>
    );
  }

  if (r.open.length > 0) {
    return (
      <Modal title="Settle open orders first" sub="Take payment or void them before closing the day. Tap one to open it." onClose={onClose}>
        <div className="list">
          {r.open.map((o) => (
            <button
              key={o.id}
              type="button"
              className="list-row two"
              onClick={() => {
                useSession.getState().setOrder(o.id);
                router.push("/order");
              }}
            >
              <span>
                <span className="strong">{orderLabel(o, tables)}</span>
                <span className="row-note">#{o.number}</span>
              </span>
              <span className="num">{m(computeTotals(o).balance)}</span>
            </button>
          ))}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title="Close the day"
      sub="Count the drawer before you see what it should hold"
      onClose={onClose}
      foot={
        shown && counted != null ? (
          <HoldButton className="btn primary lg" ms={1400} onHold={() => onConfirm(counted)}>
            Hold to close the day
          </HoldButton>
        ) : (
          <button type="button" className="btn primary lg" disabled={counted == null} onClick={() => setShown(true)}>
            Check the count
          </button>
        )
      }
    >
      <form
        className="col"
        style={{ gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (counted != null) setShown(true);
        }}
      >
        <CashCount
          label="Cash counted in the drawer"
          value={value}
          onChange={(v) => {
            setValue(v);
            setShown(false);
          }}
        />
      </form>
      {shown && counted != null && (
        <>
          <div className="kv">
            <Row k="Should be" v={m(r.cash.expected)} />
            <Row k="Counted" v={m(counted)} />
            <Row k={counted === r.cash.expected ? "Exactly right" : counted > r.cash.expected ? "Over" : "Short"} v={m(Math.abs(counted - r.cash.expected))} total />
          </div>
          <div className="mute small">Closing ends trading and prints the Z report.</div>
        </>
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
      {line("Given free", a(r.comps))}
      {line("Voids", a(r.voids))}
    </div>
  );
}
