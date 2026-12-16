"use client";

import { useEffect, useState } from "react";
import { create } from "zustand";
import { shareVenue, useLink } from "@/lib/engine";
import { usePos } from "@/lib/store";
import { LinkModal } from "./Devices";
import { PHONE } from "./motion";
import { QrCode } from "./QrCode";
import { Modal } from "./ui";

// Showing the demo on two devices at once. Each browser starts with a made-up restaurant of its own, so a phone and
// a computer only see the same one after one has scanned the other. Scanning is all it takes.

type Ask = { kind: "device" } | { kind: "customer"; tableId: string | null };
const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));
const close = () => useAsk.setState({ ask: null });
/** True while a code is on screen. */
export const useAsking = () => useAsk((s) => !!s.ask);

const address = (tableId: string | null) => `/g/${useLink.getState().venue ?? "here"}${tableId ? `/${tableId}` : ""}`;

/** Shows a code to scan, so the order really comes from a phone. On a phone it opens there and then. */
export function openCustomer(tableId: string | null) {
  if (window.matchMedia(PHONE).matches) window.open(address(tableId), "_blank");
  else useAsk.setState({ ask: { kind: "customer", tableId } });
}

export const openDevice = () => useAsk.setState({ ask: { kind: "device" } });

export function TogetherHost() {
  const ask = useAsk((s) => s.ask);
  return ask ? <Together ask={ask} /> : null;
}

function Together({ ask }: { ask: Ask }) {
  const venue = useLink((s) => s.venue);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const table = usePos((s) => (ask.kind === "customer" ? s.tables.find((t) => t.id === ask.tableId)?.name : undefined));

  useEffect(() => {
    if (venue) return;
    setError("");
    shareVenue().catch((e: Error) => setError(e.message));
  }, [venue, tries]);

  if (ask.kind === "device" && venue) return <LinkModal known={null} onClose={close} onJoined={() => {}} />;

  const customer = ask.kind === "customer";
  return (
    <Modal
      title={customer ? "Order as a customer" : "Link another device"}
      sub={customer ? "Point your phone\u2019s camera at this. What you order shows up here at once." : "Point the other device\u2019s camera at this."}
      onClose={close}
      foot={
        customer ? (
          <a className="btn lg" href={address(ask.tableId)} target="_blank" rel="noreferrer" onClick={close}>
            Open it on this screen instead
          </a>
        ) : error ? (
          <button type="button" className="btn primary lg" onClick={() => setTries(tries + 1)}>
            Try again
          </button>
        ) : undefined
      }
    >
      {error ? (
        <div className="note" role="alert">
          {error}
        </div>
      ) : customer && venue ? (
        <>
          <QrCode text={`${location.origin}${address(ask.tableId)}`} size={208} label="Code to order as a customer" />
          <div className="mute small" style={{ textAlign: "center" }}>
            {table ? `You are sitting at table ${table}.` : "For collection."}
          </div>
        </>
      ) : (
        <div className="empty">Making a code</div>
      )}
    </Modal>
  );
}
