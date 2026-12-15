"use client";

import { useEffect, useState } from "react";

/** Four-digit PIN entry. `check` returns true when the PIN is accepted. Typing on a keyboard works too. */
export default function PinPad(props: { check: (pin: string) => boolean; length?: number; listen?: boolean }) {
  const len = props.length ?? 4;
  const [pin, setPin] = useState("");
  const [bad, setBad] = useState(false);

  function push(d: string) {
    if (pin.length >= len) return;
    const next = pin + d;
    setPin(next);
    if (next.length === len) {
      if (props.check(next)) {
        // Accepted: clear for the next person if this pad stays on screen.
        setTimeout(() => setPin(""), 250);
      } else {
        setBad(true);
        setTimeout(() => {
          setBad(false);
          setPin("");
        }, 320);
      }
    }
  }

  useEffect(() => {
    if (props.listen === false) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (/^\d$/.test(e.key)) push(e.key);
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
      else if (e.key === "Escape") setPin("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="col" style={{ alignItems: "center", gap: 20, width: "100%" }}>
      <div className={`dots${bad ? " shake" : ""}`} aria-label={`${pin.length} of ${len} digits`}>
        {Array.from({ length: len }, (_, i) => (
          <span key={i} className={i < pin.length ? "on" : ""} />
        ))}
      </div>
      <div className="pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" onClick={() => push(d)}>
            {d}
          </button>
        ))}
        <button type="button" className="word" onClick={() => setPin("")}>
          Clear
        </button>
        <button type="button" onClick={() => push("0")}>
          0
        </button>
        <button type="button" className="word" onClick={() => setPin((p) => p.slice(0, -1))}>
          Delete
        </button>
      </div>
    </div>
  );
}
