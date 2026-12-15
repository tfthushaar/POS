"use client";

import { useEffect, useRef, useState } from "react";
import { currencyExponent, money, toMajorInput, toMinor } from "@/lib/money";
import { orderLabel } from "@/lib/orders";
import { useMe } from "@/lib/session";
import { useOrder, usePos } from "@/lib/store";
import { computeTotals, lineGross, shareOfLines } from "@/lib/totals";
import type { PayMethod } from "@/lib/types";
import { printNode, Receipt } from "./Print";
import { QrCode } from "./QrCode";
import { Modal, Seg, toast } from "./ui";

const METHOD_LABEL: Record<PayMethod, string> = { card: "Card", cash: "Cash", upi: "UPI", other: "Other" };

type Split = "whole" | "equal" | "items";

export default function PayModal(props: { orderId: string; onClose: () => void; onDone: () => void }) {
  const me = useMe()!;
  const order = useOrder(props.orderId);
  const tables = usePos((s) => s.tables);
  const settings = usePos((s) => s.settings);
  const addPayment = usePos((s) => s.addPayment);

  const [split, setSplit] = useState<Split>("whole");
  const [parts, setParts] = useState(2);
  const [chosen, setPicked] = useState<string[]>([]);
  const [method, setMethod] = useState<PayMethod>(settings.paymentMethods[0] ?? "card");
  const [tipPct, setTipPct] = useState<number | "custom">(0);
  const [tipText, setTipText] = useState("");
  const [amountText, setAmountText] = useState<string | null>(null);
  const [tendered, setTendered] = useState("");
  const [lastChange, setLastChange] = useState<number | null>(null);

  const totals = order ? computeTotals(order) : null;
  // Kept with the payments, so a bill half paid by item can be put down and finished later, on any device.
  const paidLines = order?.payments.flatMap((p) => p.lineIds ?? []) ?? [];
  // Someone may be paying for the same items on another device.
  const picked = chosen.filter((id) => !paidLines.includes(id));
  const fmt = order ? { currency: order.pricing.currency, locale: order.pricing.locale } : { currency: "GBP", locale: "en-GB" };
  const m = (n: number) => money(n, fmt);
  const exp = 10 ** currencyExponent(fmt.currency);

  // What this payment should be, from the split choice. Never more than what is left.
  const suggested = (() => {
    if (!order || !totals) return 0;
    const left = totals.balance;
    if (split === "equal") return Math.min(left, Math.ceil(totals.total / parts));
    if (split === "items") {
      // The last guest settles whatever is left, so rounding never strands a penny.
      const remaining = order.lines.filter((l) => lineGross(l) > 0 && !paidLines.includes(l.id));
      if (remaining.length > 0 && remaining.every((l) => picked.includes(l.id))) return left;
      return Math.min(left, shareOfLines(order, picked));
    }
    return left;
  })();

  const due = amountText != null ? Math.min(toMinor(amountText, fmt.currency) ?? 0, totals?.balance ?? 0) : suggested;
  const tip = !settings.tipsEnabled
    ? 0
    : tipPct === "custom"
      ? toMinor(tipText || "0", fmt.currency) ?? 0
      : Math.round((due * tipPct) / 100);
  const charge = due + tip;
  const cash = method === "cash" ? toMinor(tendered || "0", fmt.currency) ?? 0 : 0;
  const change = method === "cash" && tendered ? cash - charge : 0;

  // Voided on another device while this was open: there is nothing left to take money for.
  const gone = !order || order.status === "void";
  const leave = useRef(props.onDone);
  leave.current = props.onDone;
  useEffect(() => {
    if (!gone) return;
    toast("This order was voided on another device");
    leave.current();
  }, [gone]);

  if (!order || !totals || gone) return null;
  const finished = order.status === "paid";

  function take() {
    if (!order || due <= 0) return;
    if (method === "cash" && tendered && cash < charge) return;
    addPayment(order.id, {
      method,
      amount: due,
      tip,
      tendered: method === "cash" ? (tendered ? cash : charge) : null,
      by: me.id,
      ...(split === "items" && amountText == null ? { lineIds: picked } : {}),
    });
    setLastChange(method === "cash" && tendered ? cash - charge : null);
    setPicked([]);
    setAmountText(null);
    setTendered("");
    setTipPct(0);
    setTipText("");
  }

  const cashQuick = (() => {
    const steps = [5, 10, 20, 50].map((n) => n * exp);
    const set = new Set<number>([charge]);
    for (const s of steps) set.add(Math.ceil(charge / s) * s);
    return [...set].filter((v) => v >= charge).sort((a, b) => a - b).slice(0, 4);
  })();

  if (finished) {
    return (
      <Modal title="Paid" sub={`${orderLabel(order, tables)} · #${order.number}`} onClose={props.onDone}>
        <div className="col" style={{ alignItems: "center", gap: 4, padding: "12px 0" }}>
          {lastChange != null && lastChange > 0 ? (
            <>
              <span className="label">Change</span>
              <div className="done-big num">{m(lastChange)}</div>
            </>
          ) : (
            <div className="done-big num">{m(totals.paid + totals.tip)}</div>
          )}
          {totals.tip > 0 && <span className="mute small">Includes {m(totals.tip)} tip</span>}
        </div>
        <div className="row">
          <button className="btn lg grow" onClick={() => printNode(<Receipt order={order} />)}>
            Print receipt
          </button>
          <button className="btn primary lg grow" autoFocus onClick={props.onDone}>
            New order
          </button>
        </div>
      </Modal>
    );
  }

  const payable = order.lines.filter((l) => lineGross(l) > 0);
  const methods = settings.paymentMethods;
  const paidSoFar = order.payments.length;

  return (
    <Modal title="Take payment" sub={`${orderLabel(order, tables)} · #${order.number}`} onClose={props.onClose} wide>
      <div className="pay-top">
        <div>
          <div className="label">Total</div>
          <div className="big num">{m(totals.total)}</div>
        </div>
        <div>
          <div className="label">Paid</div>
          <div className="big num">{m(totals.paid)}</div>
        </div>
        <div>
          <div className="label">Left to pay</div>
          <div className="big num">{m(totals.balance)}</div>
        </div>
      </div>

      <div className="between wrap row">
        <Seg<Split>
          value={split}
          onChange={(v) => {
            setSplit(v);
            setAmountText(null);
          }}
          options={[
            { value: "whole", label: "Whole bill" },
            { value: "equal", label: "Split equally" },
            { value: "items", label: "By item" },
          ]}
        />
        {split === "equal" && (
          <div className="row">
            <span className="mute small">Ways</span>
            <Seg<number>
              value={parts}
              onChange={(v) => {
                setParts(v);
                setAmountText(null);
              }}
              options={[2, 3, 4, 5, 6, 8].map((n) => ({ value: n, label: String(n) }))}
            />
          </div>
        )}
      </div>

      {split === "equal" && (
        <div className="mute small">
          Guest {Math.min(paidSoFar + 1, parts)} of {parts} · {m(Math.ceil(totals.total / parts))} each
        </div>
      )}

      {split === "items" && (
        <div className="col" style={{ gap: 0, border: "1px solid var(--line)", borderRadius: 6, maxHeight: 220, overflowY: "auto" }}>
          {payable.map((l) => {
            const done = paidLines.includes(l.id);
            const on = picked.includes(l.id);
            return (
              <button
                key={l.id}
                type="button"
                disabled={done}
                className="between"
                onClick={() => {
                  setAmountText(null);
                  setPicked(on ? picked.filter((x) => x !== l.id) : [...picked, l.id]);
                }}
                style={{
                  padding: "10px 12px",
                  border: 0,
                  borderBottom: "1px solid var(--line)",
                  background: on ? "var(--fg)" : "transparent",
                  color: on ? "var(--bg)" : done ? "var(--faint)" : "inherit",
                  textAlign: "left",
                  textDecoration: done ? "line-through" : "none",
                }}
              >
                <span>
                  {l.qty} {l.name}
                </span>
                <span className="num">{m(lineGross(l))}</span>
              </button>
            );
          })}
          <div className="faint small" style={{ padding: "8px 12px" }}>
            Service, tax and discounts are shared out in proportion.
          </div>
        </div>
      )}

      <div className="cols" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 20 }}>
        <div className="col" style={{ gap: 14 }}>
          <label className="field">
            <span className="label">Amount</span>
            <input
              className="input num"
              inputMode="decimal"
              value={amountText ?? toMajorInput(suggested, fmt.currency)}
              onChange={(e) => setAmountText(e.target.value)}
              style={{ height: 48, fontSize: 18 }}
            />
          </label>

          {settings.tipsEnabled && (
            <div className="col">
              <span className="label">Tip</span>
              <div className="choices">
                <button type="button" className={`choice${tipPct === 0 ? " on" : ""}`} onClick={() => setTipPct(0)}>
                  None
                </button>
                {settings.tipPresets.map((p) => (
                  <button key={p} type="button" className={`choice${tipPct === p ? " on" : ""}`} onClick={() => setTipPct(p)}>
                    {p}%
                  </button>
                ))}
                <button type="button" className={`choice${tipPct === "custom" ? " on" : ""}`} onClick={() => setTipPct("custom")}>
                  Other
                </button>
              </div>
              {tipPct === "custom" && (
                <input className="input num" inputMode="decimal" autoFocus placeholder="0.00" value={tipText} onChange={(e) => setTipText(e.target.value)} />
              )}
            </div>
          )}
        </div>

        <div className="col" style={{ gap: 14 }}>
          <div className="col">
            <span className="label">Method</span>
            <Seg<PayMethod> block value={method} onChange={setMethod} options={methods.map((x) => ({ value: x, label: METHOD_LABEL[x] }))} />
          </div>

          {method === "cash" && (
            <div className="col">
              <span className="label">Cash received</span>
              <div className="choices">
                {cashQuick.map((v) => (
                  <button key={v} type="button" className="choice num" onClick={() => setTendered(toMajorInput(v, fmt.currency))}>
                    {v === charge ? "Exact" : m(v)}
                  </button>
                ))}
              </div>
              <input className="input num" inputMode="decimal" placeholder="Or type the amount" value={tendered} onChange={(e) => setTendered(e.target.value)} />
              {tendered && (
                <div className="between">
                  <span className="mute">{change >= 0 ? "Change" : "Short by"}</span>
                  <span className="num strong" style={{ fontSize: 18 }}>
                    {m(Math.abs(change))}
                  </span>
                </div>
              )}
            </div>
          )}

          {method === "upi" && <UpiQr upiId={settings.upiId} payee={settings.businessName} amount={charge} currency={fmt.currency} note={`Order ${order.number}`} />}
          {method === "card" && <div className="note">Take the card on the terminal, then confirm here.</div>}
        </div>
      </div>

      <button
        className="btn primary lg block"
        disabled={due <= 0 || (method === "cash" && !!tendered && cash < charge)}
        onClick={take}
      >
        {due <= 0 ? "Choose what to pay" : `Take ${m(charge)}${tip ? ` incl. ${m(tip)} tip` : ""}`}
      </button>

      {order.payments.length > 0 && (
        <div className="col" style={{ gap: 4 }}>
          <span className="label">Payments so far</span>
          {order.payments.map((p) => (
            <div key={p.id} className="between small">
              <span>{METHOD_LABEL[p.method]}</span>
              <span className="num">
                {m(p.amount)}
                {p.tip ? ` + ${m(p.tip)} tip` : ""}
              </span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function UpiQr(props: { upiId: string; payee: string; amount: number; currency: string; note: string }) {
  if (!props.upiId) return <div className="note">Add a UPI ID in Setup to show a payment QR code.</div>;
  const major = (props.amount / 10 ** currencyExponent(props.currency)).toFixed(2);
  const uri = `upi://pay?pa=${encodeURIComponent(props.upiId)}&pn=${encodeURIComponent(props.payee)}&am=${major}&cu=INR&tn=${encodeURIComponent(props.note)}`;
  return (
    <div className="col" style={{ alignItems: "center", gap: 4 }}>
      <QrCode text={uri} label="UPI payment code" />
      <span className="mute small">Scan with any UPI app · {props.upiId}</span>
    </div>
  );
}
