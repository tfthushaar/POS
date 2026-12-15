"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { money } from "@/lib/money";
import { elapsedMin } from "@/lib/orders";
import { useMe, useNow, useSession } from "@/lib/session";
import { useCurrentDay, usePos } from "@/lib/store";
import { computeTotals } from "@/lib/totals";
import type { Table } from "@/lib/types";
import { Modal, toast } from "./ui";

export default function Tables() {
  const me = useMe()!;
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const tickets = usePos((s) => s.tickets);
  const day = useCurrentDay();
  const setOrder = useSession((s) => s.setOrder);
  const router = useRouter();
  const now = useNow(30_000);
  const [seat, setSeat] = useState<Table | null>(null);

  const open = orders.filter((o) => o.status === "open" && o.tableId);
  const byTable = new Map(open.map((o) => [o.tableId!, o]));
  const seated = open.reduce((s, o) => s + o.guests, 0);

  function openOrder(id: string) {
    setOrder(id);
    router.push("/order");
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="h1">Tables</h1>
        <div className="mute">
          {byTable.size} of {tables.length} seated · {seated} guests
        </div>
      </div>
      <div className="floor">
        {tables.map((t) => {
          const o = byTable.get(t.id);
          if (!o) {
            return (
              <button key={t.id} className="table" onClick={() => (day ? setSeat(t) : toast("Start the day on the Order screen first"))}>
                <span className="t-name">{t.name}</span>
                <span className="mute small">{t.seats} seats · free</span>
              </button>
            );
          }
          const total = computeTotals(o);
          const readyAt = [...new Set(tickets.filter((k) => k.orderId === o.id && k.status === "ready").map((k) => k.station))];
          const ready = readyAt.length > 0;
          const cooking = tickets.some((k) => k.orderId === o.id && k.status === "new");
          const status = o.billPrintedAt ? "Bill printed" : ready ? `Ready at ${readyAt.join(" and ")}` : cooking ? "In the kitchen" : o.lines.some((l) => !l.sentAt) ? "Not sent" : "Seated";
          return (
            <button key={t.id} className={`table ${o.billPrintedAt ? "bill" : "busy"}`} onClick={() => openOrder(o.id)}>
              <div className="between" style={{ alignItems: "flex-start" }}>
                <span className="t-name">{t.name}</span>
                <span className="num small">{elapsedMin(o.createdAt, now)}m</span>
              </div>
              <div className="col" style={{ gap: 2 }}>
                <span className={`small ${ready && !o.billPrintedAt ? "strong" : ""}`}>{status}</span>
                <div className="between small">
                  <span className="mute">{o.guests} guests</span>
                  <span className="num">{money(total.balance, { currency: o.pricing.currency, locale: o.pricing.locale })}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {seat && (
        <Modal title={`Table ${seat.name}`} sub={`${seat.seats} seats`} onClose={() => setSeat(null)}>
          <span className="label">How many guests?</span>
          <div className="grid-pick">
            {Array.from({ length: Math.max(seat.seats, 8) }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                className="choice num"
                onClick={() => {
                  const id = usePos.getState().createOrder({ type: "dine-in", tableId: seat.id, guests: n }, me.id);
                  setSeat(null);
                  if (id) openOrder(id);
                }}
              >
                {n}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
