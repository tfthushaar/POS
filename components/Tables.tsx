"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { money } from "@/lib/money";
import { dayOf, daysOn, hhmm, now as timeNow, timeIn } from "@/lib/clock";
import { askedFor, clock, elapsedMin, lasted, plural, samePhone, sentFrom, takenTables, uid } from "@/lib/orders";
import { useMe, useNow, useSession } from "@/lib/session";
import { useCurrentDay, usePos } from "@/lib/store";
import { computeTotals } from "@/lib/totals";
import type { Booking, Table } from "@/lib/types";
import { openInbox } from "./Inbox";
import { PHONE, typing, useMedia, WIDE } from "./motion";
import { Field, Menu, Modal, Seg, toast } from "./ui";

type View = "floor" | "bookings";

/**
 * The floor, and who is expected. A large screen shows both at once, so seating a booking never means changing
 * screens; a smaller one shows one or the other.
 */
export default function Tables() {
  const asked = useSearchParams().get("view");
  const [view, setView] = useState<View>("floor");
  useEffect(() => {
    if (asked === "bookings") setView("bookings");
  }, [asked]);
  const wide = useMedia(WIDE);
  const phone = useMedia(PHONE);
  const bookings = usePos((s) => s.bookings);
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const guestOrders = usePos((s) => s.guestOrders);
  const now = useNow(30_000);
  const today = dayOf(now);
  const upcoming = bookings.filter((b) => (b.status === "booked" && dayOf(b.at) === today) || b.status === "waiting").length;
  const seated = orders.filter((o) => o.status === "open" && o.tableId);
  const use = (
    <span className="mute">
      {takenTables(orders, guestOrders).size} of {plural(tables.length, "table")} in use
      {!phone && ` · ${plural(seated.reduce((n, o) => n + o.guests, 0), "guest")}`}
    </span>
  );

  if (wide) {
    return (
      <div className="page">
        <div className="hall with-day">
          <div>
            <div className="hall-top">{use}</div>
            <Floor now={now} />
          </div>
          <div className="hall-side">
            <Bookings now={now} />
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <div className="page-head">
        <Seg<View>
          label="What to look at"
          value={view}
          onChange={setView}
          options={[
            { value: "floor", label: "Floor" },
            { value: "bookings", label: upcoming ? `Bookings ${upcoming}` : "Bookings" },
          ]}
        />
        {view === "floor" && use}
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
  const items = usePos((s) => s.items);
  const groups = usePos((s) => s.modifierGroups);
  const settings = usePos((s) => s.settings);

  /** What guests at a table want from the team right now, most pressing first. */
  const wants = (tableId: string) =>
    sentFrom(tableId, asked).length
      ? "New order"
      : calls.some((c) => c.tableId === tableId && c.kind === "help")
        ? "Needs help"
        : calls.some((c) => c.tableId === tableId && c.kind === "bill")
          ? "Wants bill"
          : "";

  /** Opening a table that asked for someone answers it. Returns true when there is an order to check first. */
  function attend(tableId: string): boolean {
    if (sentFrom(tableId, asked).length) {
      openInbox(tableId);
      return true;
    }
    for (const c of calls) if (c.tableId === tableId && c.kind === "help") usePos.getState().answerCall(c.id);
    return false;
  }

  const open = orders.filter((o) => o.status === "open" && o.tableId);
  const byTable = new Map(open.map((o) => [o.tableId!, o]));
  // The next booking on each table in the coming three hours.
  const nextBooking = (tableId: string) =>
    bookings
      .filter((b) => b.status === "booked" && b.tableId === tableId && b.at > now - 30 * 60_000 && b.at < now + 3 * 3600_000)
      .sort((a, b) => a.at - b.at)[0];

  return (
    <>
      {tables.length === 0 && <div className="empty">No tables yet. Add them in Setup, Tables.</div>}
      <div className={`floor${tables.length <= 16 ? " roomy" : ""}`}>
        {tables.map((t) => {
          const o = byTable.get(t.id);
          const b = nextBooking(t.id);
          const want = wants(t.id);
          const sent = sentFrom(t.id, asked);
          if (!o && sent.length) {
            // Guests who sat down and ordered by themselves. They have no bill until someone takes the order.
            const rows = sent.flatMap((g) => askedFor(g, items, groups));
            return (
              <button key={t.id} type="button" className="table busy" onClick={() => openInbox(t.id)}>
                <div className="between" style={{ alignItems: "flex-start" }}>
                  <span className="t-name">{t.name}</span>
                  <span className="num small">{lasted(elapsedMin(sent[0].at, now))}</span>
                </div>
                <div className="col tight">
                  <span className="t-want">{want}</span>
                  <div className="between small t-foot">
                    <span className="mute">{plural(rows.reduce((n, r) => n + r.l.qty, 0), "item")}</span>
                    <span className="num">{money(rows.reduce((n, r) => n + r.price, 0), settings)}</span>
                  </div>
                </div>
              </button>
            );
          }
          if (!o) {
            return (
              <button key={t.id} type="button" className={`table${want ? " asks" : ""}`} onClick={() => (!day ? toast("Start the day on the Order screen first") : attend(t.id) || setSeat(t))}>
                <span className="t-name">{t.name}</span>
                <div className="col tight">
                  {want && <span className="t-want">{want}</span>}
                  {b && <span className="t-tag">Booked {clock(b.at, locale)}</span>}
                  <span className="mute small">
                    {b ? `for ${b.size} · ` : ""}
                    {plural(t.seats, "seat")}
                    {b || want ? "" : " · free"}
                  </span>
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
            <button key={t.id} type="button" className={`table ${o.billPrintedAt ? "bill" : "busy"}`} onClick={() => attend(t.id) || openOrder(o.id)}>
              <div className="between" style={{ alignItems: "flex-start" }}>
                <span className="t-name">{t.name}</span>
                <span className="num small">{lasted(elapsedMin(o.createdAt, now))}</span>
              </div>
              <div className="col tight">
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
          <span className="cut">
            Booked {clock(b.at, locale)} · {b.name}, {b.size}
          </span>
          <button type="button" className="btn primary sm" onClick={() => props.onSeatBooking(b)}>
            Seat {b.name.split(" ")[0]}
          </button>
        </div>
      )}
      <Field group label="How many guests?">
        <div className="grid-pick">
          {Array.from({ length: Math.max(props.table.seats, 8) }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" className="choice num" onClick={() => props.onSeat(n)}>
              {n}
            </button>
          ))}
        </div>
      </Field>
    </Modal>
  );
}

/** A whole row that can be pressed, with a button of its own inside it. */
function pressable(run: () => void) {
  return {
    role: "button",
    tabIndex: 0,
    onClick: run,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      run();
    },
  } as const;
}

function Bookings({ now }: { now: number }) {
  const bookings = usePos((s) => s.bookings);
  const tables = usePos((s) => s.tables);
  const locale = usePos((s) => s.settings.locale);
  const day = useCurrentDay();
  const { openOrder, me } = useSeat();
  const [edit, setEdit] = useState<Booking | null>(null);
  const [seating, setSeating] = useState<Booking | null>(null);
  const today = dayOf(now);
  // Kept as "today" rather than as a date, so a screen left on overnight turns over by itself.
  const [other, setOther] = useState<number | null>(null);
  const date = other ?? today;
  const step = (days: number) => {
    const to = daysOn(date, days);
    setOther(to === today ? null : to);
  };

  const list = useMemo(
    () => bookings.filter((b) => b.status !== "waiting" && dayOf(b.at) === date).sort((a, b) => a.at - b.at),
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
    if (!day) return toast("Start the day on the Order screen first");
    // It was given a table and that table is free: there is nothing left to ask.
    const id = b.tableId ? usePos.getState().seatBooking(b.id, b.tableId, me.id) : null;
    if (id) openOrder(id);
    else setSeating(b);
  }

  const dayLabel =
    date === today
      ? "Today"
      : date === daysOn(today, 1)
        ? "Tomorrow"
        : new Date(date).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });

  return (
    <>
      <div className="day-pick">
        <button type="button" className="btn sm" onClick={() => step(-1)}>
          Previous
        </button>
        <span className="day-name" aria-live="polite">
          {dayLabel}
        </span>
        <button type="button" className="btn sm" onClick={() => step(1)}>
          Next
        </button>
        {date !== today && (
          <button type="button" className="btn ghost sm" onClick={() => setOther(null)}>
            Today
          </button>
        )}
      </div>

      <div className="cols">
        {date === today && (
          <section className="section">
            <div className="section-head">
              <h2 className="h2">Waitlist</h2>
              <button type="button" className="btn sm" aria-label="Add to waitlist" onClick={() => setEdit(blank("waiting"))}>
                Add
              </button>
            </div>
            {waiting.length === 0 ? (
              <div className="mute">Nobody is waiting.</div>
            ) : (
              <div className="list">
                {waiting.map((b) => {
                  const waited = elapsedMin(b.at, now);
                  const over = !!b.quoteMin && waited > b.quoteMin;
                  return (
                    <div key={b.id} className="list-row" {...pressable(() => setEdit(b))}>
                      <span className="num strong">{lasted(waited)}</span>
                      <span style={{ minWidth: 0 }}>
                        <span className="strong">{b.name || "Walk-in"}</span>
                        <span className="row-note">
                          {plural(b.size, "guest")}
                          {b.quoteMin ? ` · quoted ${b.quoteMin} min` : ""}
                          {b.phone ? ` · ${b.phone}` : ""}
                          {over && <span className="strong"> · over</span>}
                        </span>
                      </span>
                      <button
                        type="button"
                        className={`btn sm${over ? " primary" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          startSeating(b);
                        }}
                      >
                        Seat
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        <section className="section">
          <div className="section-head">
            <h2 className="h2">
              Bookings
              {list.length > 0 && (
                <span className="mute small" style={{ fontWeight: 400 }}>
                  {" "}
                  {list.length} · {plural(covers, "guest")}
                </span>
              )}
            </h2>
            <button type="button" className="btn sm" aria-label="Add booking" onClick={() => setEdit(blank("booked"))}>
              Add
            </button>
          </div>
          {list.length === 0 ? (
            <div className="mute">None {date === today ? "today" : "on this day"}.</div>
          ) : (
            <div className="list">
              {list.map((b) => {
                const table = tables.find((t) => t.id === b.tableId);
                const done = b.status !== "booked";
                return (
                  <div key={b.id} className={`list-row${done ? " past" : ""}`} {...pressable(() => setEdit(b))}>
                    <span className="num strong">{clock(b.at, locale)}</span>
                    <span style={{ minWidth: 0 }}>
                      <span className={done ? "" : "strong"}>{b.name}</span>
                      <span className="row-note">
                        {plural(b.size, "guest")}
                        {table ? ` · table ${table.name}` : ""}
                        {b.note ? ` · ${b.note}` : ""}
                      </span>
                    </span>
                    {b.status === "booked" && date === today ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          startSeating(b);
                        }}
                      >
                        Seat
                      </button>
                    ) : (
                      done && <span className="small">{{ booked: "", seated: "Seated", cancelled: "Cancelled", "no-show": "No-show", waiting: "Waiting" }[b.status]}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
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
  const busy = takenTables(orders, usePos((s) => s.guestOrders));
  const free = tables.filter((t) => !busy.has(t.id));
  const fits = free.filter((t) => t.seats >= booking.size);
  return (
    <Modal title={`Seat ${booking.name || "walk-in"}, ${booking.size}`} sub={fits.length ? "Tables big enough are shown first" : "No free table is big enough; any free table works"} onClose={onClose}>
      {free.length === 0 ? (
        <div className="empty">Every table is in use.</div>
      ) : (
        <div className="grid-pick">
          {[...fits, ...free.filter((t) => !fits.includes(t))].map((t) => (
            <button key={t.id} type="button" className={`choice${t.id === booking.tableId ? " on" : ""}`} style={t.seats < booking.size ? { opacity: 0.5 } : undefined} aria-label={`Table ${t.name}, ${plural(t.seats, "seat")}`} onClick={() => onPick(t.id)}>
              {t.name}
              <span>{plural(t.seats, "seat")}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** A day as a date box wants it: "2026-12-24". */
function dateText(at: number) {
  const d = new Date(at);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/** The moment a date box and a time box give, or null while either is only half filled in. */
function whenText(date: string, time: string): number | null {
  const [y, m, d] = date.split("-").map(Number);
  return y >= 2000 ? timeIn(new Date(y, m - 1, d).getTime(), time) : null;
}

function BookingModal({ booking, onClose, onSeat }: { booking: Booking; onClose: () => void; onSeat: (b: Booking) => void }) {
  const tables = usePos((s) => s.tables);
  const guests = usePos((s) => s.guests);
  const exists = usePos((s) => s.bookings.some((b) => b.id === booking.id));
  const [b, setB] = useState<Booking>(booking);
  const [big, setBig] = useState(booking.size > 10 ? String(booking.size) : ""); // a party larger than the buttons go to
  const waitlist = b.status === "waiting";
  // The boxes keep what is typed. A year on its way to 2026 is "0002" first, and that must not be read or written back.
  const [date, setDate] = useState(() => dateText(dayOf(b.at)));
  const [time, setTime] = useState(() => hhmm(b.at));
  // The date is the day it is listed under. After midnight that is still the evening before, so the form says so.
  const late = dateText(b.at) !== dateText(dayOf(b.at));
  const known = b.phone.trim() ? guests.find((g) => samePhone(g.phone, b.phone)) : undefined;
  const all = usePos((s) => s.bookings);
  // Another booking on the same table within two hours either side.
  const clash = b.tableId && b.status === "booked" ? all.find((x) => x.id !== b.id && x.status === "booked" && x.tableId === b.tableId && Math.abs(x.at - b.at) < 2 * 3600_000) : undefined;
  const locale = usePos((s) => s.settings.locale);
  const act = usePos.getState();

  function setWhen(date: string, time: string) {
    setDate(date);
    setTime(time);
    const at = whenText(date, time);
    if (at) setB({ ...b, at });
  }

  const editable = b.status === "booked" || b.status === "waiting";
  const here = waitlist || dayOf(booking.at) <= dayOf(timeNow()); // nobody is seated for tomorrow
  const keep = () => act.saveBooking({ ...b, name: b.name.trim(), phone: b.phone.trim(), note: b.note.trim() }, booking);

  /** Takes it off the list, with the way back in the message. */
  function end(status: Booking["status"], says: string) {
    const before = b.status;
    act.setBookingStatus(b.id, status);
    onClose();
    toast(says, { label: "Undo", run: () => usePos.getState().setBookingStatus(b.id, before) });
  }

  return (
    <Modal
      enter
      title={exists ? b.name || (waitlist ? "Walk-in" : "Booking") : waitlist ? "Add to waitlist" : "New booking"}
      onClose={onClose}
      foot={
        editable ? (
          <>
            {exists && (
              <>
                <Menu
                  label="More"
                  className="lg"
                  items={
                    waitlist
                      ? [{ label: "Remove from the waitlist", run: () => end("cancelled", "Removed from the waitlist") }]
                      : [
                          { label: "Did not come", run: () => end("no-show", "Marked as a no-show") },
                          { label: "Cancel booking", run: () => end("cancelled", "Booking cancelled") },
                        ]
                  }
                />
                {here && (
                  <button
                    type="button"
                    className="btn lg"
                    onClick={() => {
                      keep(); // any change made here goes with them to the table
                      onSeat(b);
                    }}
                  >
                    Seat now
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              className="btn primary lg"
              disabled={!waitlist && (!b.name.trim() || !whenText(date, time))}
              onClick={() => {
                keep();
                toast(exists ? "Saved" : waitlist ? "Added to the waitlist" : "Booking saved");
                onClose();
              }}
            >
              Save
            </button>
          </>
        ) : (
          b.status !== "seated" && (
            <button
              type="button"
              className="btn primary lg"
              onClick={() => {
                act.setBookingStatus(b.id, b.quoteMin != null ? "waiting" : "booked");
                onClose();
              }}
            >
              Restore
            </button>
          )
        )
      }
    >
      {!editable && <div className="note">This booking is {b.status === "no-show" ? "marked as a no-show" : b.status}.</div>}
      <div className="form">
        <Field label="Name">
          <input className="input" autoFocus={!exists && typing()} value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} />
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
        <Field label="Guests" className="full" group>
          <div className="choices six">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" className={`choice num${b.size === n && !big ? " on" : ""}`} onClick={() => (setBig(""), setB({ ...b, size: n }))}>
                {n}
              </button>
            ))}
            <input
              className="input num"
              inputMode="numeric"
              aria-label="A larger party"
              placeholder="More"
              value={big}
              onChange={(e) => {
                const typed = e.target.value.replace(/\D/g, "").slice(0, 3);
                setBig(typed);
                setB({ ...b, size: Number(typed) || 2 });
              }}
            />
          </div>
        </Field>
        {waitlist ? (
          <Field label="Wait quoted, in minutes" className="full" group>
            <div className="choices six">
              {[5, 10, 15, 20, 30, 45].map((n) => (
                <button key={n} type="button" className={`choice num${b.quoteMin === n ? " on" : ""}`} onClick={() => setB({ ...b, quoteMin: n })}>
                  {n}
                </button>
              ))}
            </div>
          </Field>
        ) : (
          <>
            <Field label="Date">
              <input className="input" type="date" max="2099-12-31" value={date} onChange={(e) => setWhen(e.target.value, time)} />
            </Field>
            <Field label="Time" hint={late && `After midnight, so early on ${new Date(b.at).toLocaleDateString(locale, { weekday: "long" })}.`}>
              <input className="input" type="time" step={900} value={time} onChange={(e) => setWhen(date, e.target.value)} />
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
    </Modal>
  );
}
