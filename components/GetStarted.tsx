"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useDevice } from "@/lib/device";
import { askVenue, useLink, venueInfo } from "@/lib/engine";
import { usePos } from "@/lib/store";
import type { Tab } from "./Setup";

/** Shown to a new restaurant until it has the basics, or until someone says they are done with it. */
export function useTodo(): boolean {
  const demo = usePos((s) => !!s.settings.demo);
  const hidden = useDevice((s) => s.startDone);
  const basics = usePos((s) => s.items.length > 0 && s.staff.length > 1 && !!s.settings.address && s.days.length > 0);
  return !demo && !hidden && !basics;
}

/** What to do next, in the order that gets a new restaurant trading soonest. Nothing here is required. */
export default function GetStarted({ go }: { go: (tab: Tab, paste?: boolean) => void }) {
  const items = usePos((s) => s.items.length);
  const staff = usePos((s) => s.staff.length);
  const address = usePos((s) => s.settings.address);
  const taxLabel = usePos((s) => s.settings.taxIdLabel);
  const traded = usePos((s) => s.days.length > 0);
  const venue = useLink((s) => s.venue);
  const hide = useDevice((s) => s.setStartDone);
  const [devices, setDevices] = useState(0);
  const [canLink, setCanLink] = useState(false);
  const router = useRouter();

  useEffect(() => {
    void venueInfo().then((v) => setCanLink(!!v?.available));
    if (venue) askVenue<unknown[]>({ do: "devices" }).then((l) => setDevices(l.length), () => {});
  }, [venue]);

  const steps: { title: string; text: string; done: boolean; act: string; run: () => void }[] = [
    { title: "Add your menu", text: "Paste it from your website or a document. Names, prices and categories are read for you to check.", done: items > 0, act: "Add menu", run: () => go("menu", true) },
    { title: "Add your team", text: "Each person signs in with their own PIN.", done: staff > 1, act: "Add people", run: () => go("staff") },
    { title: "Fill in your receipt", text: `Your address and ${taxLabel} are printed on every bill.`, done: !!address, act: "Fill in", run: () => go("business") },
    ...(canLink ? [{ title: "Link your other devices", text: "A tablet for the kitchen, phones for the floor.", done: devices > 1, act: "Link", run: () => go("devices") }] : []),
    { title: "Start your first day", text: "Count the cash into the drawer, then take an order.", done: traded, act: "Start", run: () => router.push("/order") },
  ];
  const next = steps.find((s) => !s.done);

  return (
    <div className="col" style={{ maxWidth: 680, gap: 14 }}>
      <div className="col tight">
        <h1 className="h1">Get started</h1>
        <span className="mute">{next ? "Do these in any order. The till already works." : "All done. You are ready to trade."}</span>
      </div>
      <ol className="todo">
        {steps.map((s) => (
          <li key={s.title} className={s.done ? "done" : ""}>
            <span className={`box${s.done ? " on" : ""}`} aria-hidden />
            <div className="grow">
              <div className="strong">{s.title}</div>
              <div className="mute small">{s.text}</div>
            </div>
            {s.done ? (
              <span className="mute small">Done</span>
            ) : (
              <button type="button" className={`btn${s === next ? " primary" : ""}`} onClick={s.run}>
                {s.act}
              </button>
            )}
          </li>
        ))}
      </ol>
      <div>
        <button
          type="button"
          className="btn ghost sm"
          style={{ marginLeft: -10 }}
          onClick={() => {
            hide(true);
            go("business");
          }}
        >
          Hide this list
        </button>
      </div>
    </div>
  );
}
