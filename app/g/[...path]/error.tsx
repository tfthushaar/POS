"use client";

import { useEffect } from "react";
import { report } from "@/lib/problems";

/** For a guest at the table: staff can always take the order instead. */
export default function GuestTrouble({ error, retry }: { error: Error; retry: () => void }) {
  useEffect(() => report(error), [error]);
  return (
    <main className="lock">
      <div className="col first-in" style={{ gap: 16 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="h1">The menu did not load</h1>
          <div className="mute">Try again, or ask a member of staff to take your order.</div>
        </div>
        <button className="btn primary lg" onClick={() => retry()}>
          Try again
        </button>
      </div>
    </main>
  );
}
