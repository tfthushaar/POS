"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { hearOrder, readOrder, useAi, warmAi } from "@/lib/ai";
import { LIMITS, type OrderMenuItem, type ReadOrderRequest, type ReadOrderResult } from "@/lib/ai-types";
import { now, timeMeant } from "@/lib/clock";
import { clashes, clock, missingChoices, plural, TYPE_LABEL } from "@/lib/orders";
import { usePos, type NewLine, type OrderPatch } from "@/lib/store";
import type { Order } from "@/lib/types";
import { Modal } from "./ui";

/**
 * Type, paste or say an order ("two fish and chips, one no peas, and a cola, collection at 7:30 for Dan")
 * and get ticket lines to check before they are added. Simple orders are read on this device at once, and
 * so is everything when the AI cannot be reached. Speaking needs the AI to turn sound into words.
 */
export default function QuickOrder(props: { order: Order | null; onAdd: (lines: NewLine[], meta: OrderPatch) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)} title="Type, paste or say an order">
        Quick order
      </button>
      {open && (
        <QuickOrderModal
          order={props.order}
          onClose={() => setOpen(false)}
          onAdd={(lines, meta) => {
            props.onAdd(lines, meta);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

type Read = ReadOrderResult & { tableId: string | null; tableNote: string; plain: boolean };

function QuickOrderModal(props: { order: Order | null; onClose: () => void; onAdd: (lines: NewLine[], meta: OrderPatch) => void }) {
  const items = usePos((s) => s.items);
  const categories = usePos((s) => s.categories);
  const groups = usePos((s) => s.modifierGroups);
  const tables = usePos((s) => s.tables);
  const orders = usePos((s) => s.orders);
  const locale = usePos((s) => s.settings.locale);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "reading" | "listening">("");
  const [error, setError] = useState("");
  const [read, setRead] = useState<Read | null>(null);
  const ai = useAi();
  useEffect(warmAi, []);
  const rec = useRec((blob) => void heard(blob), setError);

  const menu = useMemo<OrderMenuItem[]>(
    () =>
      items.slice(0, LIMITS.menuItems).map((i) => ({
        id: i.id,
        name: i.name,
        category: categories.find((c) => c.id === i.categoryId)?.name ?? "",
        groups: i.modifierGroupIds
          .map((g) => groups.find((x) => x.id === g))
          .filter((g) => !!g)
          .map((g) => ({ name: g.name, min: g.min, max: g.max, options: g.options.map((o) => ({ id: o.id, name: o.name })) })),
      })),
    [items, categories, groups],
  );

  // A fresh ticket can take its order type, table and guests from what was read; an order already going cannot.
  const fresh = !props.order || props.order.lines.length === 0;

  function request(value: string): ReadOrderRequest {
    const now = new Date();
    return {
      text: value.trim().slice(0, LIMITS.orderText),
      now: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
      menu,
      tables: tables.map((x) => x.name),
    };
  }

  async function readText(value: string) {
    if (!value.trim()) return;
    setError("");
    setBusy("reading");
    const r = await readOrder(request(value), ai);
    setBusy("");
    show(r.order, r.plain);
  }

  function show(r: ReadOrderResult, plain: boolean) {
    let tableId: string | null = null;
    let tableNote = "";
    if (r.table && fresh) {
      const want = r.table.toLowerCase().replace(/^table\s*/, "");
      const t = tables.find((x) => x.name.toLowerCase() === want);
      const taken = t && orders.some((o) => o.status === "open" && o.tableId === t.id && o.id !== props.order?.id);
      if (!t) tableNote = `There is no table ${r.table}.`;
      else if (taken) tableNote = `Table ${t.name} already has an order, so this is not seated there.`;
      else tableId = t.id;
    }
    setRead({ ...r, tableId, tableNote, plain });
  }

  async function heard(blob: Blob) {
    setError("");
    setBusy("listening");
    try {
      const r = await hearOrder(blob, request(text), locale.slice(0, 2).toLowerCase());
      setBusy("");
      if (!r.heard) return setError("Nothing was heard. Try again a little closer to the microphone.");
      setText(r.text);
      if (r.order) show(r.order, false);
      else await readText(r.text);
    } catch (e) {
      setBusy("");
      setError(`${e instanceof Error ? e.message : "Something went wrong."} Type the order instead.`);
    }
  }

  function add() {
    if (!read) return;
    const meta: OrderPatch = {};
    const type = read.orderType !== "unknown" && fresh ? read.orderType : (props.order?.type ?? null);
    if (fresh && read.orderType !== "unknown") meta.type = read.orderType;
    if (read.tableId) {
      meta.type = "dine-in";
      meta.tableId = read.tableId;
    }
    if (fresh && read.guests > 0) meta.guests = read.guests;
    const was = props.order?.customer ?? { name: "", phone: "", address: "" };
    if (read.customerName || read.phone || read.address) {
      meta.customer = { name: read.customerName || was.name, phone: read.phone || was.phone, address: read.address || was.address };
    }
    if (read.allergy) meta.allergy = join(props.order?.allergy, read.allergy);
    if (read.note) meta.note = join(props.order?.note, read.note);
    const at = readyTime(read.readyAt);
    if (at && (meta.type ?? type) !== "dine-in") meta.readyBy = at;
    props.onAdd(
      read.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, optionIds: l.optionIds, note: l.note })),
      meta,
    );
  }

  if (read) {
    const name = (id: string) => items.find((i) => i.id === id);
    const option = (id: string) => groups.flatMap((g) => g.options).find((o) => o.id === id)?.name;
    const at = readyTime(read.readyAt);
    const details: [string, string][] = [];
    if (fresh && read.orderType !== "unknown") details.push(["Order", TYPE_LABEL[read.orderType]]);
    if (read.tableId) details.push(["Table", tables.find((t) => t.id === read.tableId)?.name ?? ""]);
    if (fresh && read.guests > 0) details.push(["Guests", String(read.guests)]);
    if (read.customerName) details.push(["Name", read.customerName]);
    if (read.phone) details.push(["Phone", read.phone]);
    if (read.address) details.push(["Address", read.address]);
    if (at) details.push(["Ready by", clock(at, locale)]);
    if (read.note) details.push(["Note", read.note]);
    const count = read.lines.reduce((n, l) => n + l.qty, 0);
    const allergy = read.allergy ? join(props.order?.allergy, read.allergy) : (props.order?.allergy ?? "");

    return (
      <Modal
        title="Check the order"
        sub="Remove anything that is not right, then add it to the ticket."
        onClose={props.onClose}
        foot={
          <>
            <button type="button" className="btn lg" onClick={() => setRead(null)}>
              Back
            </button>
            <button type="button" className="btn primary lg" disabled={read.lines.length === 0} onClick={add}>
              Add {plural(count, "item")} to the ticket
            </button>
          </>
        }
      >
        {read.plain && <div className="note">Read without AI. Check it against what was ordered.</div>}
        {read.allergy && <div className="alert">Allergy: {read.allergy.replace(/\s*allerg(y|ies)$/i, "")}</div>}
        {read.lines.length > 0 ? (
          <div className="list">
            {read.lines.map((l, i) => {
              const it = name(l.itemId);
              const extra = [...l.optionIds.map(option).filter(Boolean), l.note].filter(Boolean).join(", ");
              const need = missingChoices(l.itemId, l.optionIds, items, groups);
              const hit = clashes(it?.allergens ?? [], allergy);
              return (
                <div key={i} className="list-row two">
                  <div className="col tight">
                    <span>
                      <span className="num strong">{l.qty}</span> {it?.name ?? "Unknown item"}
                    </span>
                    {extra && <span className="mute small">{extra}</span>}
                    {hit.length > 0 && <span className="kt-clash">Contains {hit.join(", ")}</span>}
                    {need.length > 0 && <span className="small strong">Choose {need.join(" and ").toLowerCase()} on the ticket after adding</span>}
                  </div>
                  <button type="button" className="btn ghost sm" aria-label={`Remove ${it?.name ?? "item"}`} onClick={() => setRead({ ...read, lines: read.lines.filter((_, j) => j !== i) })}>
                    Remove
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="note">Nothing on the menu was found in that order.</div>
        )}
        {read.unmatched.length > 0 && <div className="note">Not on the menu: {read.unmatched.join(", ")}</div>}
        {read.tableNote && <div className="note">{read.tableNote}</div>}
        {details.length > 0 && (
          <div className="kv">
            {details.map(([k, v]) => (
              <div key={k}>
                <span className="mute">{k}</span>
                <span>{v}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      title="Quick order"
      sub="Type, paste or say an order. You check it before anything is added."
      onClose={props.onClose}
      foot={
        <>
          {rec.supported && ai && (
            <button type="button" className={`btn lg${rec.on ? " primary" : ""}`} disabled={!!busy} onClick={() => (rec.on ? rec.stop() : void rec.start())}>
              {rec.on ? `Stop, ${rec.secs}s` : "Speak"}
            </button>
          )}
          <button type="button" className="btn primary lg" disabled={!text.trim() || !!busy || rec.on} onClick={() => void readText(text)}>
            {busy === "listening" ? "Listening back" : busy === "reading" ? "Reading" : "Read order"}
          </button>
        </>
      }
    >
      <textarea
        className="textarea"
        aria-label="The order"
        autoFocus
        rows={5}
        maxLength={LIMITS.orderText}
        value={text}
        placeholder="2 fish and chips, one without peas, and a cola. Collection at 7:30 for Dan, 07700 900123."
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy && !rec.on) void readText(text);
        }}
      />
      {error && <div className="note">{error}</div>}
    </Modal>
  );
}

function join(a: string | undefined, b: string): string {
  const x = (a ?? "").trim();
  return x && !x.toLowerCase().includes(b.toLowerCase()) ? `${x}, ${b}` : x || b;
}

/** The time an order is wanted. One already more than half an hour gone is treated as a mistake. */
function readyTime(hhmm: string): number | null {
  const at = timeMeant(hhmm);
  return at === null || at < now() - 30 * 60_000 ? null : at;
}

/** Microphone recording, stopped by hand or after the time limit. Hands the recording to `done`. */
function useRec(done: (blob: Blob) => void, fail: (msg: string) => void) {
  const [on, setOn] = useState(false);
  const [secs, setSecs] = useState(0);
  const [supported, setSupported] = useState(false);
  const live = useRef<{ mr: MediaRecorder; stream: MediaStream; timer: ReturnType<typeof setInterval> } | null>(null);
  const finish = useRef(done);
  finish.current = done;

  useEffect(() => {
    setSupported(typeof window !== "undefined" && "MediaRecorder" in window && !!navigator.mediaDevices?.getUserMedia);
    return () => {
      // Closing the window mid-recording: release the microphone and drop what was recorded.
      const r = live.current;
      live.current = null;
      if (r) {
        clearInterval(r.timer);
        r.mr.onstop = null;
        if (r.mr.state !== "inactive") r.mr.stop();
        r.stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  function stop() {
    const r = live.current;
    if (!r) return;
    clearInterval(r.timer);
    if (r.mr.state !== "inactive") r.mr.stop();
  }

  async function start() {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      fail("The microphone is blocked. Allow it in the browser, or type the order.");
      return;
    }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    mr.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      live.current = null;
      setOn(false);
      const blob = new Blob(chunks, { type: (mr.mimeType || type || "audio/webm").split(";")[0] });
      if (blob.size > 0) finish.current(blob);
    };
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      setSecs(n);
      if (n >= LIMITS.audioSeconds) stop();
    }, 1000);
    live.current = { mr, stream, timer };
    setSecs(0);
    setOn(true);
    mr.start();
  }

  return { on, secs, supported, start, stop };
}
