"use client";

import { useState } from "react";
import { CASH, coin, currencyExponent, toMajorInput } from "@/lib/money";
import { selectAll, typing } from "./motion";
import { Field, useFmt } from "./ui";

/** The cash in a drawer: type the total, or how many there are of each note and coin and it is added up for you. */
export default function CashCount({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const fmt = useFmt();
  const kinds = CASH[fmt.currency];
  const [open, setOpen] = useState(false);
  const [counted, setCounted] = useState<{ many: Record<number, string>; total: string }>({ many: {}, total: "" });
  // Once the total has been typed or picked instead, what was counted no longer says how it is made up.
  const many = value === counted.total ? counted.many : {};

  function set(kind: number, text: string) {
    const next = { ...many, [kind]: text.replace(/\D/g, "").slice(0, 5) };
    const exp = 10 ** currencyExponent(fmt.currency);
    const total = toMajorInput(kinds.reduce((sum, k) => sum + Math.round(k * exp) * Number(next[k] || 0), 0), fmt.currency);
    setCounted({ many: next, total });
    onChange(total);
  }

  return (
    <>
      <Field label={label}>
        <input
          className="input num big"
          inputMode="decimal"
          autoFocus={typing()}
          value={value}
          onFocus={selectAll}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      {kinds && !open && (
        <button type="button" className="link count-open" onClick={() => setOpen(true)}>
          Count notes and coins
        </button>
      )}
      {kinds && open && (
        <div className="count" role="group" aria-label="How many of each">
          {kinds.map((k) => (
            <label key={k}>
              <span className="num">{coin(k, fmt)}</span>
              <input
                className="input num"
                inputMode="numeric"
                enterKeyHint="next"
                autoFocus={k === kinds[0]}
                placeholder="0"
                value={many[k] ?? ""}
                onChange={(e) => set(k, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  // On to the next one, rather than starting or closing the day half counted.
                  e.preventDefault();
                  e.stopPropagation();
                  const all = [...(e.currentTarget.closest(".count")?.querySelectorAll("input") ?? [])];
                  all[all.indexOf(e.currentTarget) + 1]?.focus();
                }}
              />
            </label>
          ))}
        </div>
      )}
    </>
  );
}
