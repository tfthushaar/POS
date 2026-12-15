"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useDevice } from "@/lib/device";
import { clock } from "@/lib/orders";
import { useNow } from "@/lib/session";
import { usePos, useTicketClashes } from "@/lib/store";
import { COURSES, type Ticket } from "@/lib/types";
import { KitchenSlip, printNode } from "./Print";
import { Seg } from "./ui";

type View = "new" | "ready" | "totals";

function mmss(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** A short two-note chime, made in the browser so there is no sound file to load. */
function chime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.type = "sine";
      const t = ctx.currentTime + i * 0.16;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.32);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    // No audio on this device; the screen still updates.
  }
}

export default function Kitchen() {
  const tickets = usePos((s) => s.tickets);
  const stations = usePos((s) => s.settings.stations);
  const target = usePos((s) => s.settings.prepTargetMin);
  const locale = usePos((s) => s.settings.locale);
  const sound = useDevice((s) => s.kitchenSound);
  const setSound = useDevice((s) => s.setKitchenSound);
  const act = usePos.getState();
  const now = useNow(1000);
  const [station, setStation] = useState("all");
  const [view, setView] = useState<View>("new");

  const mine = useMemo(() => tickets.filter((t) => station === "all" || t.station === station), [tickets, station]);
  // A ticket where everything was voided stays until the kitchen clears it, so they see the void.
  const fresh = mine.filter((t) => t.status === "new").sort((a, b) => a.createdAt - b.createdAt);
  const held = mine.filter((t) => t.status === "held").sort((a, b) => a.createdAt - b.createdAt);
  const ready = mine.filter((t) => t.status === "ready").sort((a, b) => (b.readyAt ?? 0) - (a.readyAt ?? 0));
  const late = fresh.filter((t) => now - t.createdAt > target * 60_000).length;

  // Chime when a new ticket arrives.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(fresh.map((t) => t.id));
    if (seen.current && sound && [...ids].some((id) => !seen.current!.has(id))) chime();
    seen.current = ids;
  }, [fresh, sound]);

  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of fresh) for (const i of t.items) if (!i.done && !i.voided) m.set(i.name, (m.get(i.name) ?? 0) + i.qty);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [fresh]);

  return (
    <div className="page">
      <div className="page-head">
        <div className="row wrap" style={{ gap: 12 }}>
          <Seg<View>
            value={view}
            onChange={setView}
            options={[
              { value: "new", label: `To make ${fresh.length}` },
              { value: "ready", label: `Ready ${ready.length}` },
              { value: "totals", label: "Totals" },
            ]}
          />
          {stations.length > 1 && (
            <Seg<string> value={station} onChange={setStation} options={[{ value: "all", label: "All" }, ...stations.map((s) => ({ value: s, label: s }))]} />
          )}
        </div>
        <div className="row mute">
          {late > 0 && <span className="tag inv">{late} late</span>}
          <button className="btn ghost sm" onClick={() => { setSound(!sound); if (!sound) chime(); }}>
            Sound {sound ? "on" : "off"}
          </button>
          <span className="num" style={{ color: "var(--fg)", fontSize: 16 }}>
            {clock(now, locale)}
          </span>
        </div>
      </div>

      {view === "totals" ? (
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
                onBump={() => act.setTicketStatus(t.id, t.status === "new" && t.items.some((i) => !i.voided) ? "ready" : "served")}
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
          <div className="strong" style={{ fontSize: 16 }}>{t.label}</div>
          <div className="mute small">
            #{t.orderNumber} · {t.station}
            {t.course > 0 ? ` · ${COURSES[t.course]}` : ""}
          </div>
          {t.readyBy && <div className="kt-due">For {clock(t.readyBy, props.locale)}</div>}
        </div>
        <div className="num strong" style={{ fontSize: 18 }}>
          {t.status === "held" ? "Waiting" : t.status === "new" ? mmss(age) : `Ready ${mmss(age)}`}
        </div>
      </header>
      {t.allergy && <div className="kt-allergy">ALLERGY: {t.allergy}</div>}
      <div className="kt-items">
        {t.items.map((i) => (
          <button
            key={i.lineId}
            type="button"
            className={`kt-item${(t.status === "new" && i.done) || i.voided ? " done" : ""}`}
            onClick={() => !i.voided && props.onItem(i.lineId, !i.done)}
            disabled={t.status !== "new"}
            style={{ cursor: t.status === "new" ? "pointer" : "default", color: "inherit" }}
          >
            <span className="num strong">{i.qty}</span>
            <span>
              <span className={(t.status === "new" && i.done) || i.voided ? "faint" : ""}>{i.voided ? `VOID ${i.name}` : i.name}</span>
              {i.mods.length > 0 && <span className="sub" style={{ display: "block" }}>{i.mods.join(", ")}</span>}
              {i.note && <span className="sub" style={{ display: "block", color: "var(--fg)" }}>Note: {i.note}</span>}
              {!i.voided && clash.has(i.lineId) && <span className="kt-clash">Contains {clash.get(i.lineId)!.join(", ")}</span>}
            </span>
          </button>
        ))}
        {t.note && <div className="small" style={{ padding: "8px 12px", borderBottom: "1px solid var(--line)" }}>{t.note}</div>}
      </div>
      {t.status !== "held" && (
        <footer className="kt-foot">
          {t.status === "new" ? (
            <button className="btn primary grow" onClick={props.onBump}>
              {allVoid ? "Clear" : "Ready"}
            </button>
          ) : (
            <>
              <button className="btn" onClick={props.onRecall}>
                Back
              </button>
              <button className="btn primary grow" onClick={props.onBump}>
                Served
              </button>
            </>
          )}
          <button className="btn ghost" onClick={props.onPrint}>
            Print
          </button>
        </footer>
      )}
    </article>
  );
}
