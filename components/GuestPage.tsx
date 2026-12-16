"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { GUEST_LIMITS, type GuestItem, type GuestProgress, type GuestView } from "@/lib/guest";
import { openVenue, type Guest } from "@/lib/guest-source";
import { money } from "@/lib/money";
import { clashes, clock, plural } from "@/lib/orders";
import { Field, Finder, Modal, Pick, Side, Stepper, toast, ToastHost } from "./base";
import { useGlide, useSpy } from "./motion";
import OptionSheet from "./OptionSheet";

// What a guest sees after scanning the code on their table, or opening the collection link: the menu,
// what they have chosen, and how their order is getting on. No account and nothing to install.

interface Line {
  key: string;
  itemId: string;
  optionIds: string[];
  note: string;
  qty: number;
}

interface Sent {
  id: string;
  what: string;
  lines?: Line[]; // to order the same again
}

interface Kept {
  at: number;
  basket: Line[];
  sent: Sent[];
  allergy: string;
  name: string;
  phone: string;
}

const KEEP_MS = 12 * 3600_000;
const EMPTY: Kept = { at: 0, basket: [], sent: [], allergy: "", name: "", phone: "" };
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

/** The order so far stays on this phone for the evening, so closing the page by accident loses nothing. */
function useKept(key: string) {
  const [kept, setKept] = useState<Kept>(EMPTY);
  const [read, setRead] = useState(false);
  useEffect(() => {
    try {
      const was = JSON.parse(localStorage.getItem(key) ?? "null") as Kept | null;
      if (was && Date.now() - was.at < KEEP_MS) setKept({ ...EMPTY, ...was });
      else localStorage.removeItem(key);
    } catch {
      // Private browsing: it lasts until the page is closed.
    }
    setRead(true);
  }, [key]);
  useEffect(() => {
    if (!read || kept === EMPTY) return;
    try {
      localStorage.setItem(key, JSON.stringify(kept));
    } catch {
      // as above
    }
  }, [key, kept, read]);
  return [kept, (patch: Partial<Kept>) => setKept((k) => ({ ...k, ...patch, at: Date.now() })), read] as const;
}

export default function GuestPage({ venue, tableId, initial }: { venue: string; tableId: string | null; initial: GuestView | null }) {
  const here = venue === "here";
  const [view, setView] = useState<GuestView | null | undefined>(here ? undefined : initial);
  const [kept, keep, ready] = useKept(`pos-guest:${venue}:${tableId ?? "collect"}`);
  const [open, setOpen] = useState<GuestItem | null>(null);
  const [basketOpen, setBasketOpen] = useState(false);
  const source = useRef<Guest | null>(null);
  const ids = useRef<string[]>([]);
  const tried = useRef<Sent[]>([]); // sent, with no answer yet
  const latest = useRef(view);
  ids.current = kept.sent.map((s) => s.id);
  const [q, setQ] = useState("");
  const [parts, setParts] = useState(false);
  const [at, jump] = useSpy(view?.categories.map((c) => c.id) ?? [], null);
  const rail = useGlide<HTMLElement>(`${at}/${!q}`);

  useEffect(() => {
    let off = false;
    const show = (v: GuestView | null) => {
      if (off) return;
      latest.current = v;
      setView(v);
    };
    if (here) void import("@/lib/guest-here").then((m) => !off && (source.current = m.openHere(tableId, () => ids.current, show)));
    else source.current = openVenue(venue, tableId, () => ids.current, show);
    return () => {
      off = true;
    };
  }, [here, venue, tableId]);

  useEffect(() => {
    if (view) document.title = view.name;
  }, [view]);

  // Looks again often while something is under way, seldom otherwise, and never in a pocket.
  const waiting = !!view && (view.orders.some((o) => o.status === "waiting") || view.calls.length > 0);
  const busy = waiting || !!view?.orders.some((o) => o.status === "making" || o.status === "ready");
  const stuck = kept.sent.length;
  useEffect(() => {
    if (here || !ready) return;
    const look = () => !document.hidden && void source.current?.refresh();
    if (stuck) look();
    const t = setInterval(look, waiting ? 3_000 : busy ? 4_000 : 60_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [here, ready, waiting, busy, stuck]);

  if (view === undefined) return null;
  if (view === null) {
    return (
      <main className="guest">
        <div className="empty">This code does not work any more. Ask a member of staff.</div>
      </main>
    );
  }

  const m = (n: number) => money(n, view);
  const items = new Map(view.categories.flatMap((c) => c.items.map((i) => [i.id, i] as const)));
  const groupsOf = (i: GuestItem) => view.groups.filter((g) => i.groupIds.includes(g.id));
  const unit = (l: Line) => {
    const i = items.get(l.itemId);
    if (!i) return 0;
    return i.price + groupsOf(i).flatMap((g) => g.options).filter((o) => l.optionIds.includes(o.id)).reduce((s, o) => s + o.price, 0);
  };
  const basket = kept.basket;
  const count = basket.reduce((n, l) => n + l.qty, 0);
  const total = basket.reduce((s, l) => s + unit(l) * l.qty, 0);
  const inBasket = (id: string) => basket.filter((l) => l.itemId === id).reduce((n, l) => n + l.qty, 0);

  const join = (to: Line[], r: Omit<Line, "key">): Line[] => {
    const same = to.find((l) => l.itemId === r.itemId && l.note === r.note && [...l.optionIds].sort().join() === [...r.optionIds].sort().join());
    return same ? to.map((l) => (l === same ? { ...l, qty: Math.min(GUEST_LIMITS.qty, l.qty + r.qty) } : l)) : [...to, { key: random(), itemId: r.itemId, optionIds: r.optionIds, note: r.note, qty: r.qty }];
  };
  const put = (item: GuestItem, r: { optionIds: string[]; qty: number; note: string }) => keep({ basket: join(basket, { itemId: item.id, ...r }) });
  /** One less of a dish: the last one chosen, where it was chosen in more ways than one. */
  function less(id: string) {
    const l = [...basket].reverse().find((x) => x.itemId === id);
    if (l) setQty(l.key, l.qty - 1);
  }
  /** The same round once more. What has sold out or left the menu since is not asked for. */
  function again(lines: Line[]) {
    const can = lines.filter((l) => items.get(l.itemId)?.soldOut === false);
    if (can.length < lines.length) toast(can.length ? "Some of it has sold out" : "That has sold out");
    if (!can.length) return;
    keep({ basket: can.reduce(join, basket) });
    setBasketOpen(true);
  }
  const term = q.trim().toLowerCase();
  const shown = view.categories.map((c) => ({ ...c, items: c.items.filter((i) => !term || i.name.toLowerCase().includes(term)) })).filter((c) => c.items.length > 0);
  function goTo(part: string) {
    flushSync(() => {
      setQ("");
      setParts(false);
    });
    jump(part);
  }
  const setQty = (key: string, qty: number) => keep({ basket: qty > 0 ? basket.map((l) => (l.key === key ? { ...l, qty } : l)) : basket.filter((l) => l.key !== key) });

  async function call(kind: "help" | "bill") {
    try {
      await source.current?.call(kind); // the button itself then says so
    } catch (e) {
      toast((e as Error).message);
    }
  }

  return (
    <main className="guest">
      <header className="guest-head">
        <div className="grow">
          <h1 className="h1">{view.name}</h1>
          <div className="mute">{view.table ? `Table ${view.table.name}` : "Order for collection"}</div>
        </div>
        {view.table && view.ordering && (
          <button type="button" className="btn" disabled={view.calls.includes("help")} onClick={() => void call("help")}>
            {view.calls.includes("help") ? "Staff have been told" : "Call staff"}
          </button>
        )}
      </header>

      {!view.ordering && <div className="note guest-pad">{view.why}</div>}

      <Progress here={here} view={view} sent={kept.sent} onBill={() => void call("bill")} onAgain={view.ordering ? again : undefined} onClear={(id) => keep({ sent: kept.sent.filter((s) => s.id !== id) })} />

      {/* With room beside the menu its parts stay in view. On a phone one button holds them. */}
      {view.categories.length > 1 && (
        <div className="rail guest-rail">
          <nav className="glide" ref={rail} aria-label="Parts of the menu">
            {view.categories.map((c) => (
              <button type="button" key={c.id} className={at === c.id && !q ? "on" : ""} aria-current={at === c.id && !q ? "true" : undefined} onClick={() => goTo(c.id)}>
                {c.name}
              </button>
            ))}
          </nav>
        </div>
      )}
      <div className="guest-top">
        <Finder
          q={q}
          setQ={setQ}
          label="Search the menu"
          short="Search"
          before={
            view.categories.length > 1 && (
              <Pick label="Parts of the menu" onClick={() => setParts(true)}>
                {view.categories.find((c) => c.id === at)?.name ?? "Menu"}
              </Pick>
            )
          }
        />
      </div>
      {parts && (
        <Side title="Menu" onClose={() => setParts(false)}>
          {view.categories.map((c) => (
            <button type="button" key={c.id} className="side-row" aria-current={at === c.id ? "true" : undefined} onClick={() => goTo(c.id)}>
              {c.name}
            </button>
          ))}
        </Side>
      )}
      {term && shown.length === 0 && <div className="empty">Nothing matches &ldquo;{q.trim()}&rdquo;.</div>}

      {shown.map((c) => (
        <section key={c.id} id={`s-${c.id}`} className="guest-cat">
          <h2 className="h2">{c.name}</h2>
          {c.items.map((i) => {
            const n = inBasket(i.id);
            return (
              <div key={i.id} className={`guest-item${i.soldOut ? " out" : ""}`}>
                <button type="button" className="guest-about" disabled={i.soldOut || !view.ordering} onClick={() => setOpen(i)}>
                  <span className="name">{i.name}</span>
                  {i.allergens.length > 0 && <span className="mute small">Contains {i.allergens.join(", ")}</span>}
                  <span className="num">{i.soldOut ? "Sold out" : m(i.price)}</span>
                </button>
                {!i.soldOut &&
                  view.ordering &&
                  (n ? (
                    <Stepper
                      value={n}
                      less={`One less ${i.name}`}
                      more={`One more ${i.name}`}
                      moreOff={!groupsOf(i).length && n >= GUEST_LIMITS.qty}
                      onChange={(to) => (to < n ? less(i.id) : groupsOf(i).length ? setOpen(i) : put(i, { optionIds: [], qty: 1, note: "" }))}
                    />
                  ) : (
                    <button type="button" className="btn" aria-label={`Add ${i.name}`} onClick={() => (groupsOf(i).length ? setOpen(i) : put(i, { optionIds: [], qty: 1, note: "" }))}>
                      Add
                    </button>
                  ))}
              </div>
            );
          })}
        </section>
      ))}

      <footer className="guest-pad mute small">
        {view.taxAdded && <p>{view.taxAdded} is added to the prices shown.</p>}
        <p>Allergens are listed as the restaurant has entered them. If you have an allergy, tell us when you order and speak to a member of staff.</p>
        {view.address && <p>{view.address}</p>}
      </footer>

      {count > 0 && view.ordering && (
        <div className="guest-bar">
          <button type="button" className="btn primary lg block" onClick={() => setBasketOpen(true)}>
            <span>See your order · {plural(count, "item")}</span>
            <span className="num">{m(total)}</span>
          </button>
        </div>
      )}

      {open && (
        <OptionSheet
          name={open.name}
          price={open.price}
          groups={groupsOf(open)}
          money={m}
          maxQty={GUEST_LIMITS.qty}
          about={open.allergens.length > 0 ? <div className="mute small">Contains {open.allergens.join(", ")}</div> : undefined}
          onClose={() => setOpen(null)}
          onSave={(r) => {
            put(open, r);
            setOpen(null);
          }}
        />
      )}

      {basketOpen && (
        <Basket
          view={view}
          kept={kept}
          keep={keep}
          items={items}
          unit={unit}
          total={total}
          money={m}
          setQty={setQty}
          onClose={() => setBasketOpen(false)}
          onSend={async (ask, what) => {
            const from = source.current;
            if (!from) return;
            const done = (s: Sent) => keep({ basket: [], sent: [...kept.sent, s], allergy: ask.allergy, name: ask.name, phone: ask.phone });
            // If an answer was lost on the way, the order may still have arrived. Find out before sending another.
            const arrived = async () => {
              ids.current = [...ids.current, ...tried.current.map((t) => t.id)];
              await from.refresh().catch(() => {});
              return tried.current.find((t) => latest.current?.orders.some((o) => o.id === t.id));
            };
            if (tried.current.some((t) => t.id !== ask.id)) {
              const was = await arrived();
              tried.current = tried.current.filter((t) => t === was);
              if (was) {
                tried.current = [];
                done(was);
                toast("Your order did arrive the first time");
                setBasketOpen(false);
                return;
              }
            }
            if (!tried.current.some((t) => t.id === ask.id)) tried.current.push({ id: ask.id, what, lines: basket });
            ids.current = [...ids.current, ask.id];
            try {
              await from.order(ask);
            } catch (e) {
              if (!(await arrived())) throw e;
            }
            tried.current = [];
            done({ id: ask.id, what, lines: basket });
            setBasketOpen(false);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}
      <ToastHost />
    </main>
  );
}

const SAYS: Record<GuestProgress["status"], { table: string; collect: string }> = {
  waiting: { table: "Sent. Staff are checking it.", collect: "Sent. Waiting for the restaurant to confirm." },
  declined: { table: "The restaurant could not take this order.", collect: "The restaurant could not take this order." },
  making: { table: "Confirmed. The kitchen is making it.", collect: "Confirmed. The kitchen is making it." },
  ready: { table: "Ready. It is on its way to you.", collect: "Ready to collect." },
  served: { table: "Served. Enjoy.", collect: "Collected. Thank you." },
  cancelled: { table: "Cancelled. Ask a member of staff.", collect: "Cancelled. Please call the restaurant." },
};

function Progress({ view, here, sent, onBill, onAgain, onClear }: { view: GuestView; here: boolean; sent: Sent[]; onBill: () => void; onAgain?: (lines: Line[]) => void; onClear: (id: string) => void }) {
  const mine = sent.flatMap((s) => {
    const at = view.orders.find((o) => o.id === s.id);
    return at ? [{ ...at, what: s.what, lines: s.lines }] : [];
  });
  // A waiter may have taken the order. The bill can be asked for from here either way.
  const bill = !!view.table && view.hasBill;
  if (!mine.length && !bill) return null;
  return (
    <section className="guest-pad guest-progress" aria-live="polite">
      {[...mine].reverse().map((o) => {
        const over = o.status === "served" || o.status === "declined" || o.status === "cancelled";
        return (
          <div key={o.id} className={`guest-status${over ? " over" : ""}`}>
            <div className="strong">{SAYS[o.status][view.table ? "table" : "collect"]}</div>
            {!view.table && o.number && !over && (
              <div>
                Order #{o.number}
                {o.status === "making" && o.readyBy ? `, ready about ${clock(o.readyBy, view.locale)}` : ""}
              </div>
            )}
            {o.reason && <div>{o.reason}</div>}
            <div className="small quiet">{o.what}</div>
            {over && (
              <div className="row" style={{ gap: 16 }}>
                {onAgain && o.status === "served" && o.lines && (
                  <button type="button" className="link" onClick={() => onAgain(o.lines!)}>
                    Order the same again
                  </button>
                )}
                <button type="button" className="link" onClick={() => onClear(o.id)}>
                  Hide
                </button>
              </div>
            )}
          </div>
        );
      })}
      {here && view.demo && mine.some((o) => o.status === "waiting") && (
        <div className="mute small">It went to the till in this browser. Is your till on another device? Tap Customer there and scan the code with this one.</div>
      )}
      {bill && (
        <button type="button" className="btn lg" disabled={view.calls.includes("bill")} onClick={onBill}>
          {view.calls.includes("bill") ? "You have asked for the bill" : "Ask for the bill"}
        </button>
      )}
    </section>
  );
}

function Basket(props: {
  view: GuestView;
  kept: Kept;
  keep: (p: Partial<Kept>) => void;
  items: Map<string, GuestItem>;
  unit: (l: Line) => number;
  total: number;
  money: (n: number) => string;
  setQty: (key: string, qty: number) => void;
  onClose: () => void;
  onSend: (ask: import("@/lib/guest").GuestAsk, what: string) => Promise<void>;
}) {
  const { view, kept, items, money: m } = props;
  const [allergic, setAllergic] = useState<boolean | null>(kept.allergy ? true : null);
  const [note, setNote] = useState("");
  const [readyBy, setReadyBy] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One id for as long as this stays the same order: trying again can never order it twice.
  const id = useMemo(random, [kept.basket]);

  const empty = kept.basket.length === 0;
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    if (empty) close.current();
  }, [empty]);

  const optionNames = (l: Line) => view.groups.flatMap((g) => g.options).filter((o) => l.optionIds.includes(o.id)).map((o) => o.name);
  const times = useMemo(() => {
    const step = 15 * 60_000;
    const first = Math.ceil((view.now + view.collectionMin * 60_000 + 60_000) / step) * step;
    return Array.from({ length: 12 }, (_, i) => first + i * step);
  }, [view.now, view.collectionMin]);

  const missing = !view.table && !kept.name.trim() ? "Add your name" : !view.table && kept.phone.replace(/\D/g, "").length < 7 ? "Add your phone number" : allergic === null ? "Answer the allergy question" : allergic && !kept.allergy.trim() ? "Say what you are allergic to" : "";

  async function send() {
    setBusy(true);
    setError("");
    try {
      await props.onSend(
        {
          id,
          tableId: view.table?.id ?? null,
          name: kept.name.trim(),
          phone: kept.phone.trim(),
          allergy: allergic ? kept.allergy.trim() : "",
          note: note.trim(),
          readyBy,
          lines: kept.basket.map(({ itemId, optionIds, note: n, qty }) => ({ itemId, optionIds, note: n, qty })),
        },
        kept.basket.map((l) => `${l.qty} ${items.get(l.itemId)?.name ?? ""}`).join(", "),
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Your order"
      sub={view.table ? `Table ${view.table.name}` : "For collection"}
      onClose={props.onClose}
      foot={
        <>
          {error && (
            <div className="note" style={{ width: "100%" }} role="alert">
              {error}
            </div>
          )}
          <button type="button" className="btn primary lg" disabled={busy || !!missing} onClick={() => void send()}>
            {busy ? "Sending" : missing || (view.direct && !allergic && view.table ? "Send to the kitchen" : "Send order")}
          </button>
        </>
      }
    >
      <div>
        {kept.basket.map((l) => {
          const i = items.get(l.itemId);
          const hit = allergic && i ? clashes(i.allergens, kept.allergy) : [];
          const more = [...optionNames(l), l.note].filter(Boolean).join(", ");
          return (
            <div key={l.key} className="guest-line">
              <div className="grow">
                <div className={i && !i.soldOut ? "" : "strike"}>{i?.name ?? "No longer on the menu"}</div>
                {more && <div className="mute small">{more}</div>}
                {i?.soldOut && <div className="small strong">Sold out. Take it off to send the rest.</div>}
                {hit.length > 0 && <div className="kt-clash">Contains {hit.join(", ")}</div>}
              </div>
              <Stepper
                tall
                value={l.qty}
                max={GUEST_LIMITS.qty}
                less={l.qty === 1 ? `Remove ${i?.name ?? "item"}` : "One less"}
                moreOff={!i || i.soldOut}
                onChange={(n) => props.setQty(l.key, n)}
              />
              <span className="num guest-price">{m(props.unit(l) * l.qty)}</span>
            </div>
          );
        })}
      </div>

      <Field group label={<span className="strong">Does anyone have an allergy?</span>}>
        <div className="choices two">
          <button type="button" className={`choice${allergic === false ? " on" : ""}`} onClick={() => setAllergic(false)}>
            No
          </button>
          <button type="button" className={`choice${allergic ? " on" : ""}`} onClick={() => setAllergic(true)}>
            Yes
          </button>
        </div>
        {allergic && (
          <>
            <input className="input tall" autoFocus={!kept.allergy} maxLength={GUEST_LIMITS.allergy} aria-label="Allergies" placeholder="e.g. nuts, milk" value={kept.allergy} onChange={(e) => props.keep({ allergy: e.target.value })} />
            <span className="mute small">Staff read this before anything is cooked. Please speak to them too.</span>
          </>
        )}
      </Field>

      {!view.table && (
        <>
          <div className="guest-two">
            <Field label="Your name">
              <input className="input tall" autoComplete="name" maxLength={GUEST_LIMITS.name} value={kept.name} onChange={(e) => props.keep({ name: e.target.value })} />
            </Field>
            <Field label="Phone number">
              <input className="input tall" type="tel" autoComplete="tel" maxLength={GUEST_LIMITS.phone} value={kept.phone} onChange={(e) => props.keep({ phone: e.target.value })} />
            </Field>
          </div>
          <Field label="Collect at">
            <select className="select tall" value={readyBy ?? ""} onChange={(e) => setReadyBy(Number(e.target.value) || null)}>
              <option value="">As soon as possible, {view.collectionMin} min</option>
              {times.map((t) => (
                <option key={t} value={t}>
                  {clock(t, view.locale)}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}

      <Field label="Anything else?">
        <input className="input tall" maxLength={GUEST_LIMITS.note} placeholder="Optional" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      <div className="col tight">
        <div className="between strong">
          <span>Total</span>
          <span className="num">{m(props.total)}</span>
        </div>
        <span className="mute small">
          {view.service && `${view.service} is added to the bill. It is optional: ask and it comes off. `}
          {view.taxAdded && `${view.taxAdded} is added to the bill. `}
          {view.table ? "You pay at the end, with staff." : "You pay when you collect. The restaurant keeps your name and number with this order."}
        </span>
      </div>
    </Modal>
  );
}
