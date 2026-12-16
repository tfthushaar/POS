"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { now } from "@/lib/clock";
import { amount, money } from "@/lib/money";
import { clock, orderLabel, plural, ticketRows, together, TYPE_LABEL } from "@/lib/orders";
import { usePos, useTicketClashes } from "@/lib/store";
import { computeTotals, lineGross, lineUnit, splitTax } from "@/lib/totals";
import { COURSES, type Order, type Ticket } from "@/lib/types";

const usePrint = create<{ node: ReactNode; seq: number; paper: "roll" | "page" }>(() => ({ node: null, seq: 0, paper: "roll" }));

/** Renders `node` into the print area and opens the browser's print dialog. `page` is for a normal printer. */
export function printNode(node: ReactNode, paper: "roll" | "page" = "roll") {
  usePrint.setState((s) => ({ node, seq: s.seq + 1, paper }));
}

export function PrintHost() {
  const { node, seq, paper } = usePrint();
  useEffect(() => {
    if (!seq) return;
    // Two frames so the portal has painted before the dialog snapshots the page.
    const id = requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    return () => cancelAnimationFrame(id);
  }, [seq]);
  if (typeof document === "undefined") return null;
  return createPortal(<div id="print" className={paper}>{node}</div>, document.body);
}

const PAY_LABEL: Record<string, string> = { cash: "Cash", card: "Card", upi: "UPI", other: "Other" };

function pct(n: number) {
  return `${Number(n.toFixed(3))}%`;
}

/** A bill before payment, or a receipt after. */
export function Receipt({ order }: { order: Order }) {
  const settings = usePos((s) => s.settings);
  const tables = usePos((s) => s.tables);
  const staff = usePos((s) => s.staff);
  const p = order.pricing;
  const fmt = { currency: p.currency, locale: p.locale };
  const t = computeTotals(order);
  const server = staff.find((x) => x.id === order.staffId)?.name ?? "";
  const paid = order.status === "paid";
  const when = new Date(order.closedAt ?? now());

  return (
    <div className="receipt">
      <h3>{settings.businessName}</h3>
      <div className="c">{settings.address}</div>
      {settings.taxId && (
        <div className="c">
          {settings.taxIdLabel} {settings.taxId}
        </div>
      )}
      <hr />
      <div className="r b">
        <span>{paid ? "Receipt" : order.status === "void" ? "Void" : "Bill"}</span>
        <span>#{order.number}</span>
      </div>
      <div>{orderLabel(order, tables)}{order.guests > 1 ? ` · ${plural(order.guests, "guest")}` : ""}</div>
      <div>
        {when.toLocaleDateString(p.locale)} {clock(when.getTime(), p.locale)}
        {server ? ` · ${server}` : ""}
      </div>
      {order.customer.phone && <div>{order.customer.phone}</div>}
      {order.type === "delivery" && order.customer.address && <div>{order.customer.address}</div>}
      <hr />
      {together(order.lines, (l) => [l.name, l.mods, lineUnit(l), !!l.voided, !!l.comp]).map((l) => (
        <div key={l.id}>
          <div className="r">
            <span>
              {l.qty} {l.name}
            </span>
            <span>{l.voided ? "void" : l.comp ? "free" : amount(l.all.reduce((s, x) => s + lineGross(x), 0), fmt)}</span>
          </div>
          {l.mods.map((m) => (
            <div key={m.id} className="ind">
              {m.name}
            </div>
          ))}
        </div>
      ))}
      <hr />
      <div className="r">
        <span>Subtotal</span>
        <span>{amount(t.subtotal, fmt)}</span>
      </div>
      {t.discount > 0 && (
        <div className="r">
          <span>Discount{order.discount?.kind === "percent" ? ` ${pct(order.discount.value)}` : ""}</span>
          <span>-{amount(t.discount, fmt)}</span>
        </div>
      )}
      {t.service > 0 && (
        <div className="r">
          <span>
            {p.serviceLabel} {pct(p.serviceRate)}
          </span>
          <span>{amount(t.service, fmt)}</span>
        </div>
      )}
      {!p.taxInclusive &&
        t.taxRows.map((r) =>
          p.taxSplit ? (
            splitTax(r.tax, p.taxSplit).map((part) => (
              <div className="r" key={`${r.rate}-${part.label}`}>
                <span>
                  {part.label} {pct(r.rate / p.taxSplit!.length)}
                </span>
                <span>{amount(part.amount, fmt)}</span>
              </div>
            ))
          ) : (
            <div className="r" key={r.rate}>
              <span>
                {p.taxLabel} {pct(r.rate)}
              </span>
              <span>{amount(r.tax, fmt)}</span>
            </div>
          ),
        )}
      {t.rounding !== 0 && (
        <div className="r">
          <span>Round off</span>
          <span>{amount(t.rounding, fmt)}</span>
        </div>
      )}
      <div className="r big">
        <span>Total</span>
        <span>{money(t.total, fmt)}</span>
      </div>
      {p.taxInclusive &&
        t.taxRows.map((r) => (
          <div className="r" key={r.rate}>
            <span>
              incl. {p.taxLabel} {pct(r.rate)}
            </span>
            <span>{amount(r.tax, fmt)}</span>
          </div>
        ))}
      {order.payments.length > 0 && <hr />}
      {order.payments.map((x) => (
        <div key={x.id}>
          <div className="r">
            <span>{PAY_LABEL[x.method]}</span>
            <span>{amount(x.amount + x.tip, fmt)}</span>
          </div>
          {x.tip > 0 && (
            <div className="r ind">
              <span>incl. tip</span>
              <span>{amount(x.tip, fmt)}</span>
            </div>
          )}
          {x.tendered != null && x.tendered > x.amount + x.tip && (
            <div className="r ind">
              <span>Change</span>
              <span>{amount(x.tendered - x.amount - x.tip, fmt)}</span>
            </div>
          )}
        </div>
      ))}
      {order.refunds.map((r) => (
        <div className="r" key={r.id}>
          <span>Refund ({r.reason})</span>
          <span>-{amount(r.amount, fmt)}</span>
        </div>
      ))}
      <hr />
      {!paid && t.service > 0 && <div className="c">The service charge is optional.</div>}
      {settings.receiptFooter && <div className="c">{settings.receiptFooter}</div>}
    </div>
  );
}

/** Kitchen order ticket, for kitchens that still want paper. */
export function KitchenSlip({ ticket }: { ticket: Ticket }) {
  const locale = usePos((s) => s.settings.locale);
  const clash = useTicketClashes(ticket);
  return (
    <div className="receipt">
      <div className="r big">
        <span>{ticket.label}</span>
        <span>#{ticket.orderNumber}</span>
      </div>
      <div className="r">
        <span>{ticket.station}{ticket.round > 1 ? ` · round ${ticket.round}` : ""}</span>
        <span>{clock(ticket.createdAt, locale)}</span>
      </div>
      {(ticket.course > 0 || ticket.readyBy != null) && (
        <div className="r b">
          <span>{ticket.course > 0 ? COURSES[ticket.course] : ""}</span>
          <span>{ticket.readyBy != null ? `For ${clock(ticket.readyBy, locale)}` : ""}</span>
        </div>
      )}
      {ticket.allergy && <div className="box-inv">ALLERGY: {ticket.allergy}</div>}
      <hr />
      {ticketRows(ticket).map((i) => (
        <div key={i.lineId} style={{ fontSize: 13 }}>
          <div className="b">
            {i.voided ? "VOID " : ""}
            {i.qty} x {i.name}
          </div>
          {i.mods.map((m) => (
            <div key={m} className="ind">
              {m}
            </div>
          ))}
          {i.note && <div className="ind">Note: {i.note}</div>}
          {!i.voided && clash.has(i.lineId) && <div className="ind b">CONTAINS {clash.get(i.lineId)!.join(", ").toUpperCase()}</div>}
        </div>
      ))}
      {ticket.note && (
        <>
          <hr />
          <div>{ticket.note}</div>
        </>
      )}
    </div>
  );
}

export { TYPE_LABEL };
