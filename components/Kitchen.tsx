"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { chime, useSoundAllowed } from "@/lib/chime";
import { useDevice } from "@/lib/device";
import { clock, lasted, soldOut, ticketRows } from "@/lib/orders";
import { useNow } from "@/lib/session";
import { usePos, useTicketClashes } from "@/lib/store";
import { COURSES, type Ticket } from "@/lib/types";
import { KitchenSlip, printNode } from "./Print";
import { Finder, Seg, toast, Toggle } from "./ui";

type View = "new" | "ready" | "totals" | "out";

/** To the second while that matters, "12:05". After an hour, "1h 5m". */
function timer(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}:${String(s % 60).padStart(2, "0")}` : lasted(m);
}

/** Says these are done, from the kitchen or from the table. They leave the screen, so a slip can be undone. */
export function serve(list: Ticket[]) {
  const { setTicketStatus } = usePos.getState();
  const was = list.map((t) => [t.id, t.status] as const);
  for (const [id] of was) setTicketStatus(id, "served");
  toast(`${list[0].label} ${list.every((t) => t.items.every((i) => i.voided)) ? "cleared" : "served"}`, {
    label: "Undo",
    run: () => {
      for (const [id, status] of was) if (status === "new" || status === "ready") setTicketStatus(id, status);
    },
  });
}

export default function Kitchen() {
  const tickets = usePos((s) => s.tickets);
  const stations = usePos((s) => s.settings.stations);
  const target = usePos((s) => s.settings.prepTargetMin);
  const locale = usePos((s) => s.settings.locale);
  const gone = usePos((s) => s.items.reduce((n, i) => n + (soldOut(i) ? 1 : 0), 0));
  const sound = useDevice((s) => s.kitchenSound);
  const setSound = useDevice((s) => s.setKitchenSound);
  const allowed = useSoundAllowed();
  const act = usePos.getState();
  const now = useNow(1000);
  // Kept on this screen, so the bar's own tablet never has to choose again. A station that is gone shows everything.
  const chosen = useDevice((s) => s.station);
  const setStation = useDevice((s) => s.setStation);
  const station = stations.length > 1 && stations.includes(chosen) ? chosen : "all";
  const [view, setView] = useState<View>("new");

  const mine = useMemo(() => tickets.filter((t) => station === "all" || t.station === station), [tickets, station]);
  // A ticket where everything was voided stays until the kitchen clears it, so they see the void.
  const fresh = mine.filter((t) => t.status === "new").sort((a, b) => a.createdAt - b.createdAt);
  const held = mine.filter((t) => t.status === "held").sort((a, b) => a.createdAt - b.createdAt);
  const ready = mine.filter((t) => t.status === "ready").sort((a, b) => (b.readyAt ?? 0) - (a.readyAt ?? 0));
  const late = fresh.filter((t) => now - t.createdAt > target * 60_000).length;

  // Chime when a new ticket arrives for this station. Every station's are remembered, so looking at another is silent.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = new Set(tickets.filter((t) => t.status === "new").map((t) => t.id));
    if (before && sound && fresh.some((t) => !before.has(t.id))) chime();
  }, [tickets, fresh, sound]);

  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of fresh) for (const i of t.items) if (!i.done && !i.voided) m.set(i.name, (m.get(i.name) ?? 0) + i.qty);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [fresh]);

  return (
    <div className="page">
      <div className="page-head kds-head">
        <Seg<View>
          label="Which tickets"
          value={view}
          onChange={setView}
          options={[
            { value: "new", label: `To make ${fresh.length}` },
            { value: "ready", label: `Ready ${ready.length}` },
            { value: "totals", label: "Totals" },
            { value: "out", label: gone ? `Sold out ${gone}` : "Sold out" },
          ]}
        />
        {stations.length > 1 && <Seg<string> label="Station" value={station} onChange={setStation} options={[{ value: "all", label: "All" }, ...stations.map((s) => ({ value: s, label: s }))]} />}
        <div className="row kds-sound">
          {late > 0 && <span className="tag inv">{late} late</span>}
          <button
            type="button"
            className={`btn sm${sound && !allowed ? "" : " ghost"}`}
            onClick={() => {
              // Before the first tap the browser is keeping quiet: this tap turns the sound on, not off.
              if (sound && allowed) return setSound(false);
              setSound(true);
              chime();
            }}
          >
            {sound && !allowed ? "Tap for sound" : `Sound ${sound ? "on" : "off"}`}
          </button>
        </div>
        <span className="num strong kds-clock">{clock(now, locale)}</span>
      </div>

      {view === "out" ? (
        <OnSale station={station} />
      ) : view === "totals" ? (
        totals.length === 0 ? (
          <div className="empty">Nothing to make.</div>
        ) : (
          <div className="kv" style={{ maxWidth: 520 }}>
            {totals.map(([name, qty]) => (
              <div key={name} style={{ fontSize: 17 }}>
                <span>{name}</span>
                <span className="num strong">{qty}</span>
              </div>
            ))}
          </div>
        )
      ) : (
        <>
          {(view === "new" ? fresh : ready).length === 0 && (
            <div className="empty">{view === "new" ? "Nothing to make. New orders appear here the moment they are sent." : "Nothing waiting to go out."}</div>
          )}
          <div className="kds">
            {(view === "new" ? fresh : ready).map((t) => (
              <TicketCard
                key={t.id}
                t={t}
                now={now}
                locale={locale}
                late={t.status === "new" && now - t.createdAt > target * 60_000}
                onItem={(lineId, done) => act.markItem(t.id, lineId, done)}
                onBump={() => {
                  if (t.status !== "new" || t.items.every((i) => i.voided)) return serve([t]);
                  act.setTicketStatus(t.id, "ready");
                  toast(`${t.label} is ready`, { label: "Undo", run: () => act.setTicketStatus(t.id, "new") });
                }}
                onRecall={() => act.setTicketStatus(t.id, "new")}
                onPrint={() => printNode(<KitchenSlip ticket={t} />)}
              />
            ))}
          </div>
          {view === "new" && held.length > 0 && (
            <>
              <h2 className="h2" style={{ margin: "28px 0 12px" }}>
                Coming up <span className="mute small" style={{ fontWeight: 400 }}>· waiting for the server to start them</span>
              </h2>
              <div className="kds">
                {held.map((t) => (
                  <TicketCard key={t.id} t={t} now={now} locale={locale} late={false} onItem={() => {}} onBump={() => {}} onRecall={() => {}} onPrint={() => printNode(<KitchenSlip ticket={t} />)} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The kitchen is first to know that something has run out. Switched off here, it is off on every till and phone. */
function OnSale({ station }: { station: string }) {
  const categories = usePos((s) => s.categories);
  const items = usePos((s) => s.items);
  const [q, setQ] = useState("");
  const term = q.trim().toLowerCase();
  const shown = categories.filter((c) => station === "all" || c.station === station).map((c) => ({ c, list: items.filter((i) => i.categoryId === c.id && (!term || i.name.toLowerCase().includes(term))) })).filter((x) => x.list.length);
  return (
    <div className="on-sale">
      <Finder q={q} setQ={setQ} label="Find a dish that has run out" short="Find a dish" />
      {shown.length === 0 && <div className="empty">{term ? <>Nothing matches &ldquo;{q.trim()}&rdquo;.</> : "Nothing on the menu yet."}</div>}
      {shown.map(({ c, list }) => (
        <section key={c.id} className="cat" aria-label={c.name}>
          <h2 className="h2">{c.name}</h2>
          {list.map((i) => {
            const out = soldOut(i);
            return (
              <div key={i.id} className="dish">
                <span className={`dish-edit${out ? " out" : ""}`}>
                  <span className="name">{i.name}</span>
                </span>
                <Toggle on={!out} label={`${i.name} on sale`} onChange={() => usePos.getState().toggleAvailable(i.id)}>
                  {out ? "Sold out" : i.stock != null ? `${i.stock} left` : null}
                </Toggle>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

function TicketCard(props: {
  t: Ticket;
  now: number;
  locale: string;
  late: boolean;
  onItem: (lineId: string, done: boolean) => void;
  onBump: () => void;
  onRecall: () => void;
  onPrint: () => void;
}) {
  const { t, now } = props;
  // Cooking: time since it came in. Ready: time it has been waiting to go out, which is what the pass needs.
  const age = t.status === "ready" ? now - (t.readyAt ?? now) : now - t.createdAt;
  const allVoid = t.items.every((i) => i.voided);
  const clash = useTicketClashes(t);
  return (
    <article className={`kt${props.late ? " late" : ""}${t.status === "held" ? " held" : ""}`}>
      <header className="kt-head">
        <div>
          <div className="strong" style={{ fontSize: 17 }}>{t.label}</div>
          <div className="mute small">
            #{t.orderNumber} · {t.station}
            {t.course > 0 ? ` · ${COURSES[t.course]}` : ""}
          </div>
          {t.readyBy && <div className="kt-due">For {clock(t.readyBy, props.locale)}</div>}
        </div>
        <div className="num strong" style={{ fontSize: 18 }}>
          {t.status === "held" ? "Waiting" : t.status === "new" ? timer(age) : `Ready ${timer(age)}`}
        </div>
      </header>
      {t.allergy && <div className="kt-allergy">ALLERGY: {t.allergy}</div>}
      <div className="kt-items">
        {ticketRows(t).map((i) => (
          <button
            key={i.lineId}
            type="button"
            className={`kt-item${(t.status === "new" && i.done) || i.voided ? " done" : ""}`}
            onClick={() => !i.voided && i.all.forEach((x) => props.onItem(x.lineId, !i.done))}
            disabled={t.status !== "new"}
          >
            <span className="num strong">{i.qty}</span>
            <span>
              <span className={(t.status === "new" && i.done) || i.voided ? "faint" : ""}>{i.voided ? `VOID ${i.name}` : i.name}</span>
              {i.mods.length > 0 && <span className="sub">{i.mods.join(", ")}</span>}
              {i.note && <span className="sub" style={{ color: "var(--fg)" }}>Note: {i.note}</span>}
              {!i.voided && clash.has(i.lineId) && <span className="kt-clash">Contains {clash.get(i.lineId)!.join(", ")}</span>}
            </span>
          </button>
        ))}
        {t.note && <div className="kt-note">{t.note}</div>}
      </div>
      {t.status !== "held" && (
        <footer className="kt-foot">
          {t.status === "new" ? (
            <button type="button" className="btn primary grow" onClick={props.onBump}>
              {allVoid ? "Clear" : "Ready"}
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={props.onRecall}>
                Back
              </button>
              <button type="button" className="btn primary grow" onClick={props.onBump}>
                Served
              </button>
            </>
          )}
          <button type="button" className="btn ghost" onClick={props.onPrint}>
            Print
          </button>
        </footer>
      )}
    </article>
  );
}
