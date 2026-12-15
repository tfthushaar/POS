"use client";

import { useEffect } from "react";
import { report } from "@/lib/problems";
import "./globals.css";

/** The last resort, when even the page around the screens could not be drawn. */
export default function GlobalError({ error }: { error: Error }) {
  useEffect(() => report(error), [error]);
  return (
    <html lang="en">
      <body>
        <title>POS</title>
        <main className="lock">
          <div className="col first-in" style={{ gap: 16 }}>
            <div className="col" style={{ gap: 4 }}>
              <h1 className="h1">Something went wrong</h1>
              <div className="mute">Everything up to the last tap is saved.</div>
            </div>
            <button className="btn primary lg" onClick={() => location.reload()}>
              Reload
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
