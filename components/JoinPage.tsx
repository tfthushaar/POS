"use client";

import { useEffect, useState } from "react";
import { start, useLink } from "@/lib/engine";
import { usePos } from "@/lib/store";
import { PrintHost } from "./Print";
import { ToastHost } from "./ui";
import { Join, Page } from "./Welcome";

/** Where the QR code for linking a device leads. The code is filled in; joining still takes one tap. */
export default function JoinPage() {
  const stage = useLink((s) => s.stage);
  const venue = useLink((s) => s.venue);
  const name = usePos((s) => s.settings.businessName);
  const own = usePos((s) => !s.settings.demo);
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    setCode(new URLSearchParams(location.search).get("code") ?? "");
    start();
  }, []);

  if (code === null || (stage === "loading" && !venue)) return null;
  if (venue) {
    return (
      <Page title="This device is already linked" sub={stage === "ready" ? `It belongs to ${name}.` : undefined}>
        <a className="btn primary lg" href="/order">
          Open the till
        </a>
      </Page>
    );
  }
  return (
    <>
      <Join code={code} warn={stage === "ready" && own ? `${name} is on this device only. Joining replaces it, with all its orders. Export it first in Setup, Devices if you want to keep it.` : undefined} />
      <ToastHost />
      <PrintHost />
    </>
  );
}
