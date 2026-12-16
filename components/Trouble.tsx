"use client";

import { useEffect, useState } from "react";
import { report } from "@/lib/problems";
import { useSession } from "@/lib/session";

const AGAIN = "pos-trouble";

/** Shown in place of a screen that broke. Says what matters first: nothing is lost. */
export default function Trouble({ error, reset }: { error: Error; reset: () => void }) {
  // Twice in a minute means trying the same thing again will not help, so the open order is put aside too.
  const [again] = useState(() => {
    try {
      const last = Number(sessionStorage.getItem(AGAIN));
      sessionStorage.setItem(AGAIN, String(Date.now()));
      return Date.now() - last < 60_000;
    } catch {
      return false;
    }
  });
  useEffect(() => report(error), [error]);
  return (
    <main className="lock">
      <div className="col first-in" style={{ gap: 16 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="h1">This screen stopped working</h1>
          <div className="mute">Your orders are safe. Everything up to your last tap is saved.</div>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn primary lg grow"
            onClick={() => {
              if (again) useSession.getState().setOrder(null);
              reset();
            }}
          >
            Carry on
          </button>
          <button type="button" className="btn lg" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    </main>
  );
}
