"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { chime } from "@/lib/chime";
import { useDevice } from "@/lib/device";
import { askedFor, clashes, clock, elapsedMin, lasted, plural } from "@/lib/orders";
import { onSignOut, useMe, useNow, useSession } from "@/lib/session";
import { usePos } from "@/lib/store";
import type { GuestCall, GuestOrder } from "@/lib/types";
import { approve } from "./Approval";
import { Modal, toast, useMoney, useToast } from "./ui";

// Where the team meets what guests do on their phones: orders to check, and tables asking for someone.

const useInbox = create<{ open: boolean; table: string | null }>(() => ({ open: false, table: null }));
/** Coming from a table, what that table sent is at the top. */
export function openInbox(table: string | null = null) {
  useToast.getState().hide(); // the message that led here has done its job
  useInbox.setState({ open: true, table });
}
const close = () => useInbox.setState({ open: false });
onSignOut(close);

const tableName = (id: string | null) => {
  const t = usePos.getState().tables.find((x) => x.id === id);
  return t ? `Table ${t.name}` : "A table";
};
const callText = (c: GuestCall) => `${tableName(c.tableId)} ${c.kind === "bill" ? "wants the bill" : "needs help"}`;
const orderFrom = (g: GuestOrder) => (g.tableId ? tableName(g.tableId) : `Collection · ${g.name}`);

/** How many things from guests are waiting for someone on the team. */
export function useWaiting(): number {
  return usePos((s) => s.guestOrders.reduce((n, g) => n + (g.status === "waiting" ? 1 : 0), s.guestCalls.length));
}

/** A sound and a message the moment a guest sends something, on every screen but the kitchen's. */
export function GuestAlerts({ quiet }: { quiet: boolean }) {
  const orders = usePos((s) => s.guestOrders);
  const calls = usePos((s) => s.guestCalls);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const fresh = [...orders.filter((g) => g.status === "waiting"), ...calls];
    const before = seen.current;
    seen.current = new Set(fresh.map((x) => x.id));
    if (quiet || !before) return;
    const added = fresh.filter((x) => !before.has(x.id));
    if (!added.length) return;
    if (useDevice.getState().guestSound) chime();
    const last = added[added.length - 1];
    if (useSession.getState().staffId && !useInbox.getState().open) toast("kind" in last ? callText(last) : `New order · ${orderFrom(last)}`, { label: "Open", run: () => openInbox(last.tableId) });
  }, [orders, calls, quiet]);
  return null;
}

/** In the header, only while something is waiting. */
export function InboxButton() {
  const n = useWaiting();
  if (!n) return null;
  return (
    <button type="button" className="btn primary sm" onClick={() => openInbox()}>
      {n} from guests
    </button>
  );
}

export function InboxHost() {
  const open = useInbox((s) => s.open);
  const me = useMe();
  return open && me ? <Inbox /> : null;
}

function Inbox() {
  const orders = usePos((s) => s.guestOrders);
  const calls = usePos((s) => s.guestCalls);
  const open = usePos((s) => s.orders);
  const now = useNow(15_000);
  const router = useRouter();
  const table = useInbox((s) => s.table);
  const first = <T extends { tableId: string | null }>(list: T[]) => (table ? [...list.filter((x) => x.tableId === table), ...list.filter((x) => x.tableId !== table)] : list);
  const waiting = first(orders.filter((g) => g.status === "waiting"));
  const here = !!table && waiting[0]?.tableId === table; // the order that was tapped comes before anyone's call
  const act = usePos.getState();
  const none = !waiting.length && !calls.length;

  useEffect(() => {
    if (none) close();
  }, [none]);

  const ago = (at: number) => {
    const min = elapsedMin(at, now);
    return min ? `${lasted(min)} ago` : "just now";
  };

  const sent = waiting.map((g) => <Asked key={g.id} g={g} ago={ago(g.at)} />);

  return (
    <Modal title="From guests" sub="Sent from their own phones" onClose={close} wide>
      {here && sent[0]}
      {calls.length > 0 && (
        <div className="list">
          {first(calls).map((c) => {
            const o = open.find((x) => x.status === "open" && x.tableId === c.tableId);
            return (
              <div key={c.id} className="list-row two">
                <span>
                  <span className="strong">{callText(c)}</span>
                  <span className="row-note">{ago(c.at)}</span>
                </span>
                <span className="row">
                  {o && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        useSession.getState().setOrder(o.id);
                        router.push("/order");
                        close();
                      }}
                    >
                      Open bill
                    </button>
                  )}
                  <button type="button" className="btn primary" onClick={() => act.answerCall(c.id)}>
                    Done
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {here ? sent.slice(1) : sent}
    </Modal>
  );
}

function Asked({ g, ago }: { g: GuestOrder; ago: string }) {
  const items = usePos((s) => s.items);
  const groups = usePos((s) => s.modifierGroups);
  const locale = usePos((s) => s.settings.locale);
  const me = useMe()!;
  const m = useMoney();
  const router = useRouter();
  const act = usePos.getState();
  const rows = askedFor(g, items, groups);

  async function no() {
    const r = await approve({ title: `Decline this order?`, detail: "The guest sees the reason on their phone.", reasons: ["The kitchen is too busy", "Please order with a member of staff", "We are about to close", "Other"], needManager: false, okLabel: "Decline", me });
    if (!r) return;
    if (usePos.getState().guestOrders.find((x) => x.id === g.id)?.status === "waiting") act.declineGuestOrder(g.id, r.reason);
    else toast("Someone has already answered that order");
  }

  function yes() {
    const r = act.acceptGuestOrder(g.id, me.id);
    if (!r) toast("Everything on it has sold out. The guest has been told.");
    else if (r.held) {
      useSession.getState().setOrder(r.orderId);
      router.push("/order");
      close();
      toast("Something on it needs a choice first. Ask the guest, then Send.");
    }
    else if (r.short.length) toast(`Sent, but ${r.short.join(" and ")} had sold out. The guest has been told.`);
    else toast(`${orderFrom(g)} · sent to the kitchen`);
  }

  return (
    <div className="asked">
      <div className="between">
        <span>
          <span className="strong">{orderFrom(g)}</span> <span className="mute small">{ago}</span>
        </span>
        <span className="num strong">{m(rows.reduce((s, r) => s + r.price, 0))}</span>
      </div>
      {!g.tableId && (
        <div className="mute">
          {g.phone}
          {g.readyBy ? ` · for ${clock(g.readyBy, locale)}` : ""}
        </div>
      )}
      {g.allergy && <div className="kt-allergy">ALLERGY: {g.allergy}</div>}
      <div className="col tight">
        {rows.map(({ l, item, mods }, i) => {
          const hit = item ? clashes(item.allergens, g.allergy) : [];
          return (
            <div key={i}>
              <span className="num strong">{l.qty}</span> {item?.name ?? "No longer on the menu"}
              {mods.length > 0 && <span className="mute"> {mods.map((x) => x.name).join(", ")}</span>}
              {l.note && <span className="mute"> &ldquo;{l.note}&rdquo;</span>}
              {hit.length > 0 && <div className="kt-clash">Contains {hit.join(", ")}</div>}
            </div>
          );
        })}
      </div>
      {g.note && <div className="note">{g.note}</div>}
      <div className="row">
        <button type="button" className="btn lg" onClick={() => void no()}>
          Decline
        </button>
        <button type="button" className="btn primary lg grow" onClick={yes}>
          Accept and send {plural(g.lines.reduce((n, l) => n + l.qty, 0), "item")}
        </button>
      </div>
    </div>
  );
}
