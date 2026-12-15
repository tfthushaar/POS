"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { money } from "@/lib/money";
import { now as timeNow } from "@/lib/clock";
import { clock, elapsedMin, plural, samePhone, uid } from "@/lib/orders";
import { useMe, useNow, useSession } from "@/lib/session";
import { useCurrentDay, usePos } from "@/lib/store";
import { computeTotals } from "@/lib/totals";
import type { Booking, Table } from "@/lib/types";
import { openInbox } from "./Inbox";
import { Field, Modal, Seg, toast } from "./ui";

type View = "floor" | "bookings";

function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export default function Tables() {
  const asked = useSearchParams().get("view");
  const [view, setView] = useState<View>("floor");
  useEffect(() => {
    if (asked === "bookings") setView("bookings");
  }, [asked]);
  const bookings = usePos((s) => s.bookings);
  const now = useNow(30_000);
  const today = startOfDay(now);
  const upcoming = bookings.filter((b) => (b.status === "booked" && startOfDay(b.at) === today) || b.status === "waiting").length;
  return (
    <div className="page">
      <div className="page-head">
        <Seg<View>
          value={view}
          onChange={setView}
          options={[
            { value: "floor", label: "Floor" },
            { value: "bookings", label: upcoming ? `Bookings ${upcoming}` : "Bookings" },
          ]}
        />
      </div>
      {view === "floor" ? <Floor now={now} /> : <Bookings now={now} />}
    </div>
  );
}

function useSeat() {
  const me = useMe()!;
  const setOrder = useSession((s) => s.setOrder);
  const router = useRouter();
  return {
    openOrder(id: string) {
      setOrder(id);
      router.push("/order");
    },
    me,
  };
}

function Floor({ now }: { now: number }) {
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const tickets = usePos((s) => s.tickets);
  const bookings = usePos((s) => s.bookings);
  const locale = usePos((s) => s.settings.locale);
  const day = useCurrentDay();
  const { openOrder, me } = useSeat();
  const [seat, setSeat] = useState<Table | null>(null);
  const asked = usePos((s) => s.guestOrders);
  const calls = usePos((s) => s.guestCalls);

  /** What guests at a table want from the team right now, most pressing first. */
  const wants = (tableId: string) =>
    asked.some((g) => g.status === "waiting" && g.tableId === tableId)
      ? "New order"
      : calls.some((c) => c.tableId === tableId && c.kind === "help")
        ? "Needs help"
        : calls.some((c) => c.tableId === tableId && c.kind === "bill")
          ? "Wants bill"
          : "";

  /** Opening a table that asked for someone answers it. Returns true when there is an order to check first. */
  function attend(tableId: string): boolean {
    if (asked.some((g) => g.status === "waiting" && g.tableId === tableId)) {
      openInbox();
      return true;
    }
    for (const c of calls) if (c.tableId === tableId && c.kind === "help") usePos.getState().answerCall(c.id);
    return false;
  }

  const open = orders.filter((o) => o.status === "open" && o.tableId);
  const byTable = new Map(open.map((o) => [o.tableId!, o]));
  const seated = open.reduce((s, o) => s + o.guests, 0);
  // The next booking on each table in the coming three hours.
  const nextBooking = (tableId: string) =>
    bookings
      .filter((b) => b.status === "booked" && b.tableId === tableId && b.at > now - 30 * 60_000 && b.at < now + 3 * 3600_000)
      .sort((a, b) => a.at - b.at)[0];

  return (
    <>
      <div className="mute" style={{ marginBottom: 16 }}>
        {byTable.size} of {plural(tables.length, "table")} in use · {plural(seated, "guest")}
      </div>
      <div className="floor">
        {tables.map((t) => {
          const o = byTable.get(t.id);
          const b = nextBooking(t.id);
          const want = wants(t.id);
          if (!o) {
            return (
              <button key={t.id} className={`table${want ? " asks" : ""}`} onClick={() => (!day ? toast("Start the day on the Order screen first") : attend(t.id) || setSeat(t))}>
                <span className="t-name">{t.name}</span>
                <div className="col" style={{ gap: 2 }}>
                  {want && <span className="t-want">{want}</span>}
                  {b && <span className="t-tag">Booked {clock(b.at, locale)} for {b.size}</span>}
                  <span className="mute small">{plural(t.seats, "seat")} · free</span>
                </div>
              </button>
            );
          }
          const total = computeTotals(o);
          const readyAt = [...new Set(tickets.filter((k) => k.orderId === o.id && k.status === "ready").map((k) => k.station))];
          const waiting = tickets.some((k) => k.orderId === o.id && k.status === "held");
          const cooking = tickets.some((k) => k.orderId === o.id && k.status === "new");
          const status = o.billPrintedAt
            ? "Bill printed"
            : readyAt.length
              ? `Ready at ${readyAt.join(" and ")}`
              : cooking
                ? "In the kitchen"
                : waiting
                  ? "Next course waiting"
                  : o.lines.some((l) => !l.sentAt)
                    ? "Not sent"
                    : o.lines.length
                      ? "Eating"
                      : "Seated";
          return (
            <button key={t.id} className={`table ${o.billPrintedAt ? "bill" : "busy"}`} onClick={() => attend(t.id) || openOrder(o.id)}>
              <div className="between" style={{ alignItems: "flex-start" }}>
                <span className="t-name">{t.name}</span>
                <span className="num small">{elapsedMin(o.createdAt, now)} min</span>
              </div>
              <div className="col" style={{ gap: 2 }}>
                {want ? <span className="t-want">{want}</span> : <span className={`small ${readyAt.length && !o.billPrintedAt ? "strong" : ""}`}>{status}</span>}
                <div className="between small t-foot">
                  <span className="mute">{plural(o.guests, "guest")}</span>
                  {o.lines.length > 0 && <span className="num">{money(total.balance, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {seat && (
        <SeatModal
          table={seat}
          booking={nextBooking(seat.id)}
          onClose={() => setSeat(null)}
          onSeat={(n) => {
            const id = usePos.getState().createOrder({ type: "dine-in", tableId: seat.id, guests: n }, me.id);
            setSeat(null);
            if (id) openOrder(id);
          }}
          onSeatBooking={(b) => {
            const id = usePos.getState().seatBooking(b.id, seat.id, me.id);
            setSeat(null);
            if (id) openOrder(id);
          }}
        />
      )}
    </>
  );
}

function SeatModal(props: { table: Table; booking?: Booking; onClose: () => void; onSeat: (n: number) => void; onSeatBooking: (b: Booking) => void }) {
  const locale = usePos((s) => s.settings.locale);
  const b = props.booking;
  return (
    <Modal title={`Table ${props.table.name}`} sub={plural(props.table.seats, "seat")} onClose={props.onClose}>
      {b && (
        <div className="fire">
          <span>
            Booked {clock(b.at, locale)} · {b.name}, {b.size}
          </span>
          <button className="btn primary sm" onClick={() => props.onSeatBooking(b)}>
            Seat {b.name.split(" ")[0]}
          </button>
        </div>
      )}
      <span className="label">How many guests?</span>
      <div className="grid-pick">
        {Array.from({ length: Math.max(props.table.seats, 8) }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" className="choice num" onClick={() => props.onSeat(n)}>
            {n}
          </button>
        ))}
      </div>
    </Modal>
  );
}

function Bookings({ now }: { now: number }) {
  const bookings = usePos((s) => s.bookings);
  const tables = usePos((s) => s.tables);
  const locale = usePos((s) => s.settings.locale);
  const day = useCurrentDay();
  const { openOrder, me } = useSeat();
  const [date, setDate] = useState(() => startOfDay(now));
  const [edit, setEdit] = useState<Booking | null>(null);
  const [seating, setSeating] = useState<Booking | null>(null);
  const today = startOfDay(now);

  const list = useMemo(
    () => bookings.filter((b) => b.status !== "waiting" && startOfDay(b.at) === date).sort((a, b) => a.at - b.at),
    [bookings, date],
  );
  const waiting = useMemo(() => bookings.filter((b) => b.status === "waiting").sort((a, b) => a.at - b.at), [bookings]);
  const covers = list.filter((b) => b.status === "booked" || b.status === "seated").reduce((s, b) => s + b.size, 0);

  function blank(kind: "booked" | "waiting"): Booking {
    const at = kind === "waiting" ? timeNow() : Math.max(new Date(date).setHours(19, 0, 0, 0), Math.ceil(timeNow() / 900_000) * 900_000);
    return { id: uid(), name: "", phone: "", size: 2, at, quoteMin: kind === "waiting" ? 15 : null, tableId: null, note: "", status: kind, orderId: null, createdAt: timeNow() };
  }

  // Every way of seating a booking passes through here, so none can skip the open-day check.
  function startSeating(b: Booking) {
    if (day) setSeating(b);
    else toast("Start the day on the Order screen first");
  }

  const dayLabel = date === today ? "Today" : date === today + 86400_000 ? "Tomorrow" : new Date(date).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "short" });

  return (
    <>
      <div className="between wrap row" style={{ marginBottom: 20 }}>
        <div className="row">
          <button className="btn sm" onClick={() => setDate(startOfDay(date - 86400_000 + 3600_000))}>
            Previous
          </button>
          <span className="strong" style={{ minWidth: 150, textAlign: "center" }}>{dayLabel}</span>
          <button className="btn sm" onClick={() => setDate(startOfDay(date + 86400_000 + 3600_000))}>
            Next
          </button>
          {date !== today && (
            <button className="link" onClick={() => setDate(today)}>
              back to today
            </button>
          )}
        </div>
        <div className="row">
          {date === today && (
            <button className="btn" onClick={() => setEdit(blank("waiting"))}>
              Add to waitlist
            </button>
          )}
          <button className="btn primary" onClick={() => setEdit(blank("booked"))}>
            Add booking
          </button>
        </div>
      </div>

      {date === today && waiting.length > 0 && (
        <div className="section" style={{ marginBottom: 28 }}>
          <h2 className="h2">Waitlist</h2>
          <div className="list">
            {waiting.map((b) => {
              const waited = elapsedMin(b.at, now);
              return (
                <div key={b.id} className="list-row" role="button" tabIndex={0} onClick={() => setEdit(b)}>
                  <span className="num strong">{waited} min</span>
                  <span>
                    <span className="strong">{b.name || "Walk-in"}</span> <span className="mute">· {plural(b.size, "guest")}{b.quoteMin ? ` · quoted ${b.quoteMin} min` : ""}{b.phone ? ` · ${b.phone}` : ""}</span>
                    {b.quoteMin && waited > b.quoteMin && <span className="tag inv" style={{ marginLeft: 8 }}>over quote</span>}
                  </span>
                  <button className="btn primary sm" onClick={(e) => { e.stopPropagation(); startSeating(b); }}>
                    Seat
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="section">
        <div className="between">
          <h2 className="h2">Bookings</h2>
          <span className="mute small">{plural(list.length, "booking")} · {plural(covers, "guest")}</span>
        </div>
        {list.length === 0 ? (
          <div className="empty">No bookings {date === today ? "today" : "on this day"}.</div>
        ) : (
          <div className="list">
            {list.map((b) => {
              const table = tables.find((t) => t.id === b.tableId);
              const done = b.status !== "booked";
              return (
                <div key={b.id} className={`list-row${done ? " past" : ""}`} role="button" tabIndex={0} onClick={() => setEdit(b)}>
                  <span className="num strong">{clock(b.at, locale)}</span>
                  <span style={{ minWidth: 0 }}>
                    <span className={done ? "" : "strong"}>{b.name}</span>
                    <span className="mute"> · {plural(b.size, "guest")}{table ? ` · table ${table.name}` : ""}{b.note ? ` · ${b.note}` : ""}</span>
                  </span>
                  {b.status === "booked" && date === today ? (
                    <button className="btn sm" onClick={(e) => { e.stopPropagation(); startSeating(b); }}>
                      Seat
                    </button>
                  ) : (
                    <span className="tag">{{ booked: "Booked", seated: "Seated", cancelled: "Cancelled", "no-show": "No-show", waiting: "Waiting" }[b.status]}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {edit && <BookingModal booking={edit} onClose={() => setEdit(null)} onSeat={(b) => { setEdit(null); startSeating(b); }} />}
      {seating && (
        <PickTable
          booking={seating}
          onClose={() => setSeating(null)}
          onPick={(tableId) => {
            const id = usePos.getState().seatBooking(seating.id, tableId, me.id);
            setSeating(null);
            if (id) openOrder(id);
            else toast("That table is in use");
          }}
        />
      )}
    </>
  );
}

function PickTable({ booking, onClose, onPick }: { booking: Booking; onClose: () => void; onPick: (tableId: string) => void }) {
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const busy = new Set(orders.filter((o) => o.status === "open" && o.tableId).map((o) => o.tableId!));
  const free = tables.filter((t) => !busy.has(t.id));
  const fits = free.filter((t) => t.seats >= booking.size);
  return (
    <Modal title={`Seat ${booking.name || "walk-in"}, ${booking.size}`} sub={fits.length ? "Tables big enough are shown first" : "No free table is big enough; any free table works"} onClose={onClose}>
      {free.length === 0 ? (
        <div className="empty">Every table is in use.</div>
      ) : (
        <div className="grid-pick">
          {[...fits, ...free.filter((t) => !fits.includes(t))].map((t) => (
            <button key={t.id} type="button" className={`choice${t.id === booking.tableId ? " on" : ""}`} style={t.seats < booking.size ? { opacity: 0.5 } : undefined} onClick={() => onPick(t.id)}>
              {t.name}
              <span className="small mute" style={{ display: "block", fontSize: 10 }}>{plural(t.seats, "seat")}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

function BookingModal({ booking, onClose, onSeat }: { booking: Booking; onClose: () => void; onSeat: (b: Booking) => void }) {
  const tables = usePos((s) => s.tables);
  const guests = usePos((s) => s.guests);
  const exists = usePos((s) => s.bookings.some((b) => b.id === booking.id));
  const [b, setB] = useState<Booking>(booking);
  const waitlist = b.status === "waiting";
  const d = new Date(b.at);
  const dateValue = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const timeValue = d.toTimeString().slice(0, 5);
  const known = b.phone.trim() ? guests.find((g) => samePhone(g.phone, b.phone)) : undefined;
  const all = usePos((s) => s.bookings);
  // Another booking on the same table within two hours either side.
  const clash = b.tableId && b.status === "booked" ? all.find((x) => x.id !== b.id && x.status === "booked" && x.tableId === b.tableId && Math.abs(x.at - b.at) < 2 * 3600_000) : undefined;
  const locale = usePos((s) => s.settings.locale);
  const act = usePos.getState();

  function setDateTime(date: string, time: string) {
    const [y, m, dd] = date.split("-").map(Number);
    const [h, mi] = time.split(":").map(Number);
    if ([y, m, dd, h, mi].some((n) => Number.isNaN(n))) return;
    setB({ ...b, at: new Date(y, m - 1, dd, h, mi).getTime() });
  }

  const editable = b.status === "booked" || b.status === "waiting";

  return (
    <Modal title={exists ? b.name || "Booking" : waitlist ? "Add to waitlist" : "New booking"} onClose={onClose}>
      <div className="form" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Name">
          <input className="input" autoFocus={!exists} value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} />
        </Field>
        <Field label="Phone">
          <input className="input" inputMode="tel" value={b.phone} onChange={(e) => setB({ ...b, phone: e.target.value })} />
        </Field>
        {known && (
          <div className="note full">
            Known guest: {known.name}
            {known.allergy ? ` · allergy: ${known.allergy}` : ""}
            {known.note ? ` · ${known.note}` : ""}
          </div>
        )}
        <div className="col full">
          <span className="label">Guests</span>
          <div className="choices">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" className={`choice num${b.size === n ? " on" : ""}`} style={{ minWidth: 44 }} onClick={() => setB({ ...b, size: n })}>
                {n}
              </button>
            ))}
          </div>
        </div>
        {waitlist ? (
          <div className="col full">
            <span className="label">Wait quoted</span>
            <div className="choices">
              {[5, 10, 15, 20, 30, 45].map((n) => (
                <button key={n} type="button" className={`choice${b.quoteMin === n ? " on" : ""}`} onClick={() => setB({ ...b, quoteMin: n })}>
                  {n} min
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <Field label="Date">
              <input className="input" type="date" value={dateValue} onChange={(e) => setDateTime(e.target.value, timeValue)} />
            </Field>
            <Field label="Time">
              <input className="input" type="time" step={900} value={timeValue} onChange={(e) => setDateTime(dateValue, e.target.value)} />
            </Field>
            {clash && (
              <div className="note full">
                Table {tables.find((t) => t.id === clash.tableId)?.name} is also booked at {clock(clash.at, locale)} for {clash.name || "a guest"}.
              </div>
            )}
            <Field label="Table" className="full" hint="Optional. Shows on the floor plan.">
              <select className="select" value={b.tableId ?? ""} onChange={(e) => setB({ ...b, tableId: e.target.value || null })}>
                <option value="">Decide on the night</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    Table {t.name} · {plural(t.seats, "seat")}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        <Field label="Note" className="full">
          <input className="input" value={b.note} onChange={(e) => setB({ ...b, note: e.target.value })} placeholder="e.g. birthday, high chair" />
        </Field>
      </div>
      {editable ? (
        <div className="col">
          <button
            className="btn primary lg"
            disabled={!waitlist && !b.name.trim()}
            onClick={() => {
              act.saveBooking({ ...b, name: b.name.trim(), phone: b.phone.trim(), note: b.note.trim() }, booking);
              toast(waitlist ? "Added to the waitlist" : "Booking saved");
              onClose();
            }}
          >
            Save
          </button>
          {exists && (
            <div className="row wrap" style={{ justifyContent: "space-between" }}>
              <button
                className="btn"
                onClick={() => {
                  // Keep any edits made here before seating.
                  act.saveBooking({ ...b, name: b.name.trim(), phone: b.phone.trim(), note: b.note.trim() }, booking);
                  onSeat(b);
                }}
              >
                Seat now
              </button>
              {!waitlist && <button className="btn ghost" onClick={() => { act.setBookingStatus(b.id, "no-show"); onClose(); }}>Did not come</button>}
              <button className="btn ghost" onClick={() => { act.setBookingStatus(b.id, "cancelled"); onClose(); toast(waitlist ? "Removed from the waitlist" : "Booking cancelled"); }}>
                {waitlist ? "Remove" : "Cancel booking"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="row">
          <span className="mute grow">This booking is {b.status === "no-show" ? "marked as a no-show" : b.status}.</span>
          {b.status !== "seated" && (
            <button className="btn" onClick={() => { act.setBookingStatus(b.id, b.quoteMin != null ? "waiting" : "booked"); onClose(); }}>
              Restore
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
