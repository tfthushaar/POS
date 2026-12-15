"use client";

import { useState } from "react";
import { currencyExponent, toMajorInput, toMinor } from "@/lib/money";
import { useMe } from "@/lib/session";
import { usePos } from "@/lib/store";
import { useFmt, useMoney } from "./ui";

/** Start of day: count the cash float into the drawer. */
export default function OpenDay() {
  const me = useMe()!;
  const fmt = useFmt();
  const m = useMoney();
  const openDay = usePos((s) => s.openDay);
  const last = usePos((s) => s.days[s.days.length - 1]);
  const [value, setValue] = useState(last ? toMajorInput(last.float, fmt.currency) : "");
  const exp = 10 ** currencyExponent(fmt.currency);
  const quick = [100, 150, 200, 300].map((n) => n * exp);
  const float = toMinor(value || "0", fmt.currency);

  return (
    <div className="lock" style={{ height: "100%" }}>
      <div className="col" style={{ width: 340, gap: 18 }}>
        <div className="col" style={{ gap: 4 }}>
          <div className="h1">Start the day</div>
          <div className="mute">Count the cash in the drawer before the first order.</div>
        </div>
        <label className="field">
          <span className="label">Opening float</span>
          <input
            className="input num"
            inputMode="decimal"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && float != null) openDay(float, me.id);
            }}
            style={{ height: 52, fontSize: 20 }}
          />
        </label>
        <div className="choices">
          {quick.map((q) => (
            <button key={q} type="button" className="choice" onClick={() => setValue(toMajorInput(q, fmt.currency))}>
              {m(q)}
            </button>
          ))}
        </div>
        <button className="btn primary lg" disabled={float == null || float < 0} onClick={() => openDay(float!, me.id)}>
          Start day
        </button>
      </div>
    </div>
  );
}
