"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { useLink, venueInfo } from "@/lib/engine";
import { customerTable } from "@/lib/guest-here";
import { onSignOut, useSession } from "@/lib/session";
import { usePos } from "@/lib/store";
import { openInbox } from "./Inbox";
import { openCustomer, openDevice } from "./Together";
import { Modal, toast } from "./ui";

// Only for the demo restaurant: everything there is to try, each a tap away from where it happens.

const useGuide = create<{ open: boolean }>(() => ({ open: false }));
export const openGuide = () => useGuide.setState({ open: true });
const close = () => useGuide.setState({ open: false });
onSignOut(close);

export function DemoGuideHost() {
  return useGuide((s) => s.open) ? <DemoGuide /> : null;
}

interface Try {
  what: string;
  how: string;
  go: () => void;
}

function DemoGuide() {
  const router = useRouter();
  const venue = useLink((s) => s.venue);
  const [canLink, setCanLink] = useState(false);
  useEffect(() => void venueInfo().then((v) => setCanLink(!!v?.available)), []);

  const to = (path: string) => () => {
    router.push(path);
    close();
  };
  /** Opens a table's bill if it has one, or the floor plan when someone has already settled it. */
  const table = (n: number) => () => {
    const s = usePos.getState();
    const t = s.tables.find((x) => x.name === String(n));
    const o = t && s.orders.find((x) => x.status === "open" && x.tableId === t.id);
    if (o) useSession.getState().setOrder(o.id);
    else toast(`Table ${n} is free now`);
    to(o ? "/order" : "/tables")();
  };
  const guest = (id: string | null) => () => {
    if (canLink) openCustomer(id);
    else window.open(`/g/${venue ?? "here"}${id ? `/${id}` : ""}`, "_blank");
    close();
  };

  const groups: { name: string; tries: Try[] }[] = [
    {
      name: "Taking orders",
      tries: [
        { what: "Seat a table and order", how: "Tap a free table, say how many, tap dishes, then Send.", go: to("/tables") },
        { what: "Type or say an order", how: "On Order, tap Quick order: \u201c2 fish and chips, table 5\u201d.", go: to("/order") },
        { what: "Start the next course", how: "Table 9 has starters cooking and mains waiting.", go: table(9) },
        { what: "Handle an allergy", how: "Table 7 has a nut allergy. Clashing dishes are marked for you.", go: table(7) },
        { what: "Split a bill and take payment", how: "Table 11 has its bill. Tap Pay, then split equally or by item.", go: table(11) },
        { what: "Bookings and the waiting list", how: "Seat one at a table in a tap.", go: to("/tables?view=bookings") },
      ],
    },
    {
      name: "The customer, on their own phone",
      tries: [
        { what: "Order as a customer at a table", how: "Scan the code with your phone, send an order, and watch it arrive.", go: guest(customerTable()) },
        { what: "Order as a customer for collection", how: "Name, number and a time to collect.", go: guest(null) },
        { what: "Answer guests", how: "Check an order, then accept it into the kitchen.", go: () => { close(); if (usePos.getState().guestOrders.some((g) => g.status === "waiting") || usePos.getState().guestCalls.length) openInbox(); else toast("Nobody is waiting. Send an order as a customer first."); } },
      ],
    },
    {
      name: "Kitchen",
      tries: [{ what: "Cook from the screen", how: "Tap dishes off, then Ready. The floor plan shows it at once.", go: to("/kitchen") }],
    },
    {
      name: "Running the place",
      tries: [
        { what: "Refund or reprint a bill", how: "Open any paid order.", go: to("/orders") },
        { what: "Read the day, or an earlier one", how: "Money taken first. VAT, dishes, tips and hours are a tap away.", go: to("/reports") },
        { what: "Close the day", how: "Count the drawer and print the Z report.", go: to("/reports") },
        { what: "Change the menu", how: "Edit a dish, mark it sold out, or paste in a whole menu.", go: to("/setup?tab=menu") },
        { what: "Print table codes", how: "In Setup, Guest ordering.", go: to("/setup?tab=guests") },
        ...(canLink ? [{ what: "Link a second device", how: "Scan a code with a tablet or phone and watch both move together.", go: () => { close(); openDevice(); } }] : []),
      ],
    },
  ];

  return (
    <Modal title="What to try" sub="A made-up restaurant in the middle of service. Nothing here is real, so press anything." onClose={close} wide>
      <div className="guide">
        {groups.map((g) => (
          <section key={g.name}>
            <h3 className="label" style={{ margin: 0 }}>
              {g.name}
            </h3>
            <div className="list">
              {g.tries.map((t) => (
                <button key={t.what} type="button" className="list-row one" onClick={t.go}>
                  <span>
                    <span className="strong">{t.what}</span>
                    <span className="row-note">{t.how}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  );
}
