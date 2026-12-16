"use client";

import { useEffect, useRef, useState } from "react";
import { currencyExponent, money, toMajorInput, toMinor } from "@/lib/money";
import { orderLabel, seated } from "@/lib/orders";
import { useMe } from "@/lib/session";
import { useOrder, usePos } from "@/lib/store";
import { computeTotals, lineGross, shareOfLines } from "@/lib/totals";
import type { LinePart, PayMethod } from "@/lib/types";
import { selectAll } from "./motion";
import { printNode, Receipt } from "./Print";
import { QrCode } from "./QrCode";
import { Field, Modal, Seg, Stepper, toast } from "./ui";

const METHOD_LABEL: Record<PayMethod, string> = { card: "Card", cash: "Cash", upi: "UPI", other: "Other" };

type Split = "whole" | "equal" | "items";
const MOST_WAYS = 30;

export default function PayModal(props: { orderId: string; onClose: () => void; onDone: () => void; onTables: () => void }) {
  const me = useMe()!;
  const order = useOrder(props.orderId);
  const tables = usePos((s) => s.tables);
  const settings = usePos((s) => s.settings);
  const addPayment = usePos((s) => s.addPayment);

  const [split, setSplit] = useState<Split>("whole");
  // Shared equally almost always means by everyone at the table.
  const [parts, setParts] = useState(order?.type === "dine-in" ? Math.min(MOST_WAYS, Math.max(2, order.guests)) : 2);
  const [chosen, setPicked] = useState<LinePart[]>([]);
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
  const picked = chosen.flatMap((p) => {
    const left = paidLines.includes(p.lineId) ? 0 : (order?.lines.find((l) => l.id === p.lineId)?.qty ?? 0);
    return left > 0 ? [{ ...p, qty: Math.min(p.qty, left) }] : [];
  });
  const pickedOf = (lineId: string) => picked.find((p) => p.lineId === lineId)?.qty ?? 0;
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
      if (remaining.length > 0 && remaining.every((l) => pickedOf(l.id) === l.qty)) return left;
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
      ...(split === "items" && amountText == null ? { parts: picked } : {}),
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
      <Modal
        title="Paid"
        sub={`${orderLabel(order, tables)} · #${order.number}`}
        onClose={props.onDone}
        foot={
          <>
            <button type="button" className="btn lg grow" onClick={() => printNode(<Receipt order={order} />)}>
              Print receipt
            </button>
            {seated(order) ? (
              <button type="button" className="btn primary lg" autoFocus onClick={props.onTables}>
                Back to tables
              </button>
            ) : (
              <button type="button" className="btn primary lg" autoFocus onClick={props.onDone}>
                New order
              </button>
            )}
          </>
        }
      >
        <div className="col tight" style={{ alignItems: "center", padding: "12px 0" }}>
          {lastChange != null && lastChange > 0 && <span className="label">Change</span>}
          <div className="done-big num">{m(lastChange != null && lastChange > 0 ? lastChange : totals.paid + totals.tip)}</div>
          {totals.tip > 0 && <span className="mute small">Includes {m(totals.tip)} tip</span>}
        </div>
      </Modal>
    );
  }

  const payable = order.lines.filter((l) => lineGross(l) > 0);
  const paidSoFar = order.payments.length;
  const short = method === "cash" && !!tendered && cash < charge;

  return (
    <Modal
      title="Take payment"
      sub={`${orderLabel(order, tables)} · #${order.number}`}
      onClose={props.onClose}
      wide
      foot={
        <button type="button" className="btn primary lg" disabled={due <= 0 || short} onClick={take}>
          {due <= 0 ? "Choose what to pay" : short ? `Short by ${m(charge - cash)}` : `Take ${m(charge)}${tip ? ` with ${m(tip)} tip` : ""}`}
        </button>
      }
    >
      {/* Until something has been paid there is one number that matters. */}
      <div className="pay-sum">
        <div>
          <div className="label">{paidSoFar ? "Left to pay" : "Total"}</div>
          <div className="big num">{m(totals.balance)}</div>
        </div>
        <Seg<Split>
          label="How to split the bill"
          value={split}
          onChange={(v) => {
            setSplit(v);
            setAmountText(null);
          }}
          options={[
            { value: "whole", label: "Whole bill" },
            { value: "equal", label: "Equally" },
            { value: "items", label: "By item" },
          ]}
        />
      </div>

      {split === "equal" && (
        <Field group label={`Guest ${Math.min(paidSoFar + 1, parts)} of ${parts}, ${m(Math.ceil(totals.total / parts))} each`}>
          <Stepper
            tall
            value={parts}
            min={2}
            max={MOST_WAYS}
            less="One guest less"
            more="One guest more"
            onChange={(v) => {
              setParts(v);
              setAmountText(null);
            }}
          />
        </Field>
      )}

      {split === "items" && (
        <Field group label="Tap what this guest is paying for" hint={`${payable.some((l) => l.qty > 1) ? "Tap again for one more of the same. " : ""}Service, tax and discounts are shared out in proportion.`}>
          <div className="suggest">
            {payable.map((l) => {
              const n = pickedOf(l.id);
              const on = n > 0;
              return (
                <button
                  key={l.id}
                  type="button"
                  className={on ? "on" : ""}
                  aria-pressed={on}
                  disabled={paidLines.includes(l.id)}
                  onClick={() => {
                    setAmountText(null);
                    const rest = picked.filter((x) => x.lineId !== l.id);
                    setPicked(n < l.qty ? [...rest, { lineId: l.id, qty: n + 1 }] : rest);
                  }}
                >
                  <span>
                    {on && l.qty > 1 ? `${n} of ${l.qty}` : l.qty} {l.name}
                  </span>
                  <span className="num">{m((lineGross(l) / l.qty) * (n || l.qty))}</span>
                </button>
              );
            })}
          </div>
        </Field>
      )}

      <div className="pay-two">
        <Field group label="Paying by">
          <Seg<PayMethod> block label="Paying by" value={method} onChange={setMethod} options={settings.paymentMethods.map((x) => ({ value: x, label: METHOD_LABEL[x] }))} />
        </Field>
        <Field label="Amount">
          <input className="input num" inputMode="decimal" value={amountText ?? toMajorInput(suggested, fmt.currency)} onFocus={selectAll} onChange={(e) => setAmountText(e.target.value)} />
        </Field>

        {method === "cash" && (
          <Field group label="Cash received">
            <div className="choices">
              {cashQuick.map((v) => (
                <button key={v} type="button" className={`choice num${tendered && cash === v ? " on" : ""}`} onClick={() => setTendered(toMajorInput(v, fmt.currency))}>
                  {v === charge ? "Exact" : m(v)}
                </button>
              ))}
            </div>
            <input className="input num" inputMode="decimal" aria-label="Cash received" placeholder="Or type the amount" value={tendered} onChange={(e) => setTendered(e.target.value)} />
            {tendered && !short && (
              <div className="between">
                <span className="mute">Change to give</span>
                <span className="num strong" style={{ fontSize: 20 }}>
                  {m(change)}
                </span>
              </div>
            )}
          </Field>
        )}

        {settings.tipsEnabled && (
          <Field group label="Tip">
            <div className="choices">
              <button type="button" className={`choice${tipPct === 0 ? " on" : ""}`} onClick={() => setTipPct(0)}>
                None
              </button>
              {settings.tipPresets.map((p) => (
                <button key={p} type="button" className={`choice num${tipPct === p ? " on" : ""}`} onClick={() => setTipPct(p)}>
                  {p}%
                </button>
              ))}
              <button type="button" className={`choice${tipPct === "custom" ? " on" : ""}`} onClick={() => setTipPct("custom")}>
                Other
              </button>
            </div>
            {tipPct === "custom" && (
              <input className="input num" inputMode="decimal" aria-label="Tip" autoFocus placeholder="0.00" value={tipText} onChange={(e) => setTipText(e.target.value)} />
            )}
          </Field>
        )}
      </div>

      {method === "card" && <div className="mute small">Take the card on the terminal, then confirm here.</div>}
      {method === "upi" && <UpiQr upiId={settings.upiId} payee={settings.businessName} amount={charge} currency={fmt.currency} note={`Order ${order.number}`} />}

      {paidSoFar > 0 && (
        <div className="kv">
          <div className="sub">
            <span>Paid so far</span>
            <span className="num">
              {m(totals.paid)} of {m(totals.total)}
            </span>
          </div>
          {order.payments.map((p) => (
            <div key={p.id} className="sub">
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
