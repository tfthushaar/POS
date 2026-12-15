"use client";

import { useMemo, useState } from "react";
import { usePos } from "@/lib/store";
import type { Item } from "@/lib/types";
import { Modal, useMoney } from "./ui";

/** Pick options for an item (cooking, extras, milk). Enforces each group's minimum and maximum. */
export default function ItemOptions(props: {
  item: Item;
  initial?: { optionIds: string[]; qty: number; note: string };
  editing?: boolean;
  onSave: (r: { optionIds: string[]; qty: number; note: string }) => void;
  onClose: () => void;
}) {
  const allGroups = usePos((s) => s.modifierGroups);
  const groups = useMemo(
    () => allGroups.filter((g) => props.item.modifierGroupIds.includes(g.id)),
    [allGroups, props.item.modifierGroupIds],
  );
  const fmt = useMoney();
  const [picked, setPicked] = useState<string[]>(props.initial?.optionIds ?? []);
  const [qty, setQty] = useState(props.initial?.qty ?? 1);
  const [note, setNote] = useState(props.initial?.note ?? "");

  function toggle(groupId: string, optionId: string) {
    const g = groups.find((x) => x.id === groupId)!;
    const inGroup = picked.filter((id) => g.options.some((o) => o.id === id));
    if (picked.includes(optionId)) {
      setPicked(picked.filter((id) => id !== optionId));
    } else if (g.max === 1) {
      setPicked([...picked.filter((id) => !inGroup.includes(id)), optionId]);
    } else if (inGroup.length < g.max) {
      setPicked([...picked, optionId]);
    }
  }

  const missing = groups.filter((g) => g.options.filter((o) => picked.includes(o.id)).length < g.min);
  const extra = groups.flatMap((g) => g.options).filter((o) => picked.includes(o.id)).reduce((s, o) => s + o.price, 0);

  return (
    <Modal title={props.item.name} sub={fmt(props.item.price + extra)} onClose={props.onClose}>
      {groups.map((g) => (
        <div key={g.id} className="col">
          <div className="between">
            <span className="label">{g.name}</span>
            <span className="faint small">
              {g.min > 0 ? "Required" : "Optional"}
              {g.max > 1 ? ` · up to ${g.max}` : ""}
            </span>
          </div>
          <div className="choices">
            {g.options.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`choice${picked.includes(o.id) ? " on" : ""}`}
                onClick={() => toggle(g.id, o.id)}
              >
                {o.name}
                {o.price ? <span className="num" style={{ opacity: 0.7 }}> +{fmt(o.price)}</span> : null}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="col">
        <span className="label">Note for the kitchen</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
      </div>
      <div className="between">
        {!props.editing ? (
          <div className="stepper">
            <button type="button" onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Fewer">
              -
            </button>
            <span className="num">{qty}</span>
            <button type="button" onClick={() => setQty(qty + 1)} aria-label="More">
              +
            </button>
          </div>
        ) : (
          <span />
        )}
        <button
          className="btn primary lg"
          disabled={missing.length > 0}
          onClick={() => props.onSave({ optionIds: picked, qty, note: note.trim() })}
        >
          {missing.length > 0 ? `Choose ${missing[0].name.toLowerCase()}` : props.editing ? "Save" : `Add ${fmt((props.item.price + extra) * qty)}`}
        </button>
      </div>
    </Modal>
  );
}
