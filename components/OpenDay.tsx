"use client";

import { useState } from "react";
import { coin, currencyExponent, toMajorInput, toMinor } from "@/lib/money";
import { useMe } from "@/lib/session";
import { usePos } from "@/lib/store";
import CashCount from "./CashCount";
import { useFmt } from "./ui";

/** Start of day: count the cash float into the drawer. */
export default function OpenDay() {
  const me = useMe()!;
  const fmt = useFmt();
  const openDay = usePos((s) => s.openDay);
  const last = usePos((s) => s.days[s.days.length - 1]);
  const [value, setValue] = useState(last ? toMajorInput(last.float, fmt.currency) : "");
  const exp = 10 ** currencyExponent(fmt.currency);
  const quick = [100, 150, 200, 300].map((n) => n * exp);
  const float = toMinor(value || "0", fmt.currency);

  const ready = float != null && float >= 0;
  const start = () => ready && openDay(float, me.id);

  return (
    <div className="lock" style={{ height: "100%", minHeight: 0 }}>
      <form
        className="col"
        style={{ width: "min(340px, 100%)", gap: 18 }}
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        <div className="col tight">
          <h1 className="h1">Start the day</h1>
          <div className="mute">Count the cash in the drawer before the first order.</div>
        </div>
        <CashCount label="Opening float" value={value} onChange={setValue} />
        <div className="choices four">
          {quick.map((q) => (
            <button key={q} type="button" className={`choice num${float === q ? " on" : ""}`} onClick={() => setValue(toMajorInput(q, fmt.currency))}>
              {coin(q / exp, fmt)}
            </button>
          ))}
        </div>
        <button type="submit" className="btn primary lg" disabled={!ready}>
          Start day
        </button>
      </form>
    </div>
  );
}
