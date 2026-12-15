"use client";

import { useMemo, useState } from "react";
import { clock } from "@/lib/orders";
import { useNow } from "@/lib/session";
import { usePos } from "@/lib/store";
import type { Ticket } from "@/lib/types";
import { KitchenSlip, printNode } from "./Print";
import { Seg } from "./ui";

type View = "new" | "ready";

function mmss(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export default function Kitchen() {
  const tickets = usePos((s) => s.tickets);
  const stations = usePos((s) => s.settings.stations);
  const target = usePos((s) => s.settings.prepTargetMin);
  const locale = usePos((s) => s.settings.locale);
  const act = usePos.getState();
  const now = useNow(1000);
  const [station, setStation] = useState("all");
  const [view, setView] = useState<View>("new");

  const mine = useMemo(
    () => tickets.filter((t) => (station === "all" || t.station === station) && t.items.some((i) => !i.voided || t.status === "new")),
    [tickets, station],
  );
  const fresh = mine.filter((t) => t.status === "new").sort((a, b) => a.createdAt - b.createdAt);
  const ready = mine.filter((t) => t.status === "ready").sort((a, b) => (b.readyAt ?? 0) - (a.readyAt ?? 0));
  const list = view === "new" ? fresh : ready;
  const late = fresh.filter((t) => now - t.createdAt > target * 60_000).length;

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
            ]}
          />
          <Seg<string>
            value={station}
            onChange={setStation}
            options={[{ value: "all", label: "All" }, ...stations.map((s) => ({ value: s, label: s }))]}
          />
        </div>
        <div className="row mute">
          {late > 0 && <span className="tag inv">{late} late</span>}
          <span>Target {target} min</span>
          <span className="num" style={{ color: "var(--fg)", fontSize: 16 }}>
            {clock(now, locale)}
          </span>
        </div>
      </div>

      {list.length === 0 ? (
        <div className="empty">{view === "new" ? "Nothing to make. New orders appear here the moment they are sent." : "Nothing waiting to go out."}</div>
      ) : (
        <div className="kds">
          {list.map((t) => (
            <TicketCard
              key={t.id}
              t={t}
              now={now}
              late={t.status === "new" && now - t.createdAt > target * 60_000}
              onItem={(lineId) => act.toggleTicketItem(t.id, lineId)}
              onBump={() => act.setTicketStatus(t.id, t.status === "new" ? "ready" : "served")}
              onRecall={() => act.setTicketStatus(t.id, "new")}
              onPrint={() => printNode(<KitchenSlip ticket={t} />)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TicketCard(props: {
  t: Ticket;
  now: number;
  late: boolean;
  onItem: (lineId: string) => void;
  onBump: () => void;
  onRecall: () => void;
  onPrint: () => void;
}) {
  const { t, now } = props;
  const age = t.status === "new" ? now - t.createdAt : (t.readyAt ?? now) - t.createdAt;
  return (
    <article className={`kt${props.late ? " late" : ""}`}>
      <header className="kt-head">
        <div>
          <div className="strong" style={{ fontSize: 16 }}>{t.label}</div>
          <div className="mute small">
            #{t.orderNumber} · {t.station}
            {t.round > 1 ? ` · round ${t.round}` : ""}
          </div>
        </div>
        <div className="num strong" style={{ fontSize: 18 }}>
          {t.status === "new" ? mmss(age) : `in ${mmss(age)}`}
        </div>
      </header>
      {t.allergy && <div className="kt-allergy">ALLERGY: {t.allergy}</div>}
      <div className="kt-items">
        {t.items.map((i) => (
          <button
            key={i.lineId}
            type="button"
            className={`kt-item${i.done || i.voided ? " done" : ""}`}
            onClick={() => !i.voided && props.onItem(i.lineId)}
            disabled={t.status !== "new"}
            style={{ cursor: t.status === "new" ? "pointer" : "default", color: "inherit" }}
          >
            <span className="num strong">{i.qty}</span>
            <span>
              <span className={i.done || i.voided ? "faint" : ""}>{i.voided ? `VOID ${i.name}` : i.name}</span>
              {i.mods.length > 0 && <span className="sub" style={{ display: "block" }}>{i.mods.join(", ")}</span>}
              {i.note && <span className="sub" style={{ display: "block", color: "var(--fg)" }}>Note: {i.note}</span>}
            </span>
          </button>
        ))}
        {t.note && <div className="small" style={{ padding: "8px 12px", borderBottom: "1px solid var(--line)" }}>{t.note}</div>}
      </div>
      <footer className="kt-foot">
        {t.status === "new" ? (
          <button className="btn primary grow" onClick={props.onBump}>
            Ready
          </button>
        ) : (
          <>
            <button className="btn" onClick={props.onRecall}>
              Recall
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
    </article>
  );
}
