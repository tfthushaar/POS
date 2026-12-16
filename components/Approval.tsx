"use client";

import { useState } from "react";
import { create } from "zustand";
import { onSignOut } from "@/lib/session";
import { usePos } from "@/lib/store";
import type { Staff } from "@/lib/types";
import PinPad from "./PinPad";
import { HoldButton, Modal, Stepper } from "./ui";

export interface Approved {
  reason: string;
  approvedBy: string | null;
  qty: number; // how many of them, when that was asked
}

interface Request {
  title: string;
  detail?: string;
  reasons: string[];
  needManager: boolean;
  me: Staff;
  confirm?: boolean; // ask even when no reason or PIN is needed
  okLabel?: string;
  most?: number; // more than one: ask how many of them, starting from one
  hold?: number; // the button is held this long, in milliseconds, for what cannot be undone
  resolve: (r: Approved | null) => void;
}

const useApproval = create<{ req: Request | null }>(() => ({ req: null }));

function answer(r: Approved | null) {
  const { req } = useApproval.getState();
  useApproval.setState({ req: null });
  req?.resolve(r);
}
// A question waiting for a manager must not be answered from the lock screen by whoever comes next.
onSignOut(() => answer(null));

/**
 * Asks for a reason and, when needed, a manager's PIN. Resolves to null if cancelled.
 * A manager doing the action approves it themselves.
 */
export function approve(opts: Omit<Request, "resolve">): Promise<Approved | null> {
  const selfApproved = !opts.needManager || opts.me.role === "manager";
  if (opts.reasons.length === 0 && selfApproved && !opts.confirm) {
    return Promise.resolve({ reason: "", approvedBy: opts.needManager ? opts.me.id : null, qty: opts.most ?? 1 });
  }
  return new Promise((resolve) => useApproval.setState({ req: { ...opts, resolve } }));
}

export function ApprovalHost() {
  const req = useApproval((s) => s.req);
  return req ? <ApprovalModal key={req.title + req.detail} req={req} /> : null;
}

function ApprovalModal({ req }: { req: Request }) {
  const staff = usePos((s) => s.staff);
  const [reason, setReason] = useState(req.reasons[0] ?? "");
  const [other, setOther] = useState("");
  const most = req.most ?? 1;
  const [qty, setQty] = useState(1);
  const needsPin = req.needManager && req.me.role !== "manager";
  const finalReason = reason === "Other" ? other.trim() : reason;
  const reasonOk = req.reasons.length === 0 || finalReason.length > 0;

  const yes = () => answer({ reason: finalReason, approvedBy: req.needManager ? req.me.id : null, qty });
  const label = (req.okLabel ?? "Confirm") + (most > 1 ? ` ${qty} of ${most}` : "");
  return (
    <Modal
      title={req.title}
      sub={req.detail}
      onClose={() => answer(null)}
      foot={
        !needsPin && (
          <>
            {/* Backing out is always a plain button beside going ahead, never only the small Close. */}
            <button type="button" className="btn lg" onClick={() => answer(null)}>
              Cancel
            </button>
            {req.hold ? (
              <HoldButton className="btn primary lg" ms={req.hold} disabled={!reasonOk} onHold={yes}>
                Hold to {label.toLowerCase()}
              </HoldButton>
            ) : (
              <button type="button" className="btn primary lg" disabled={!reasonOk} onClick={yes}>
                {label}
              </button>
            )}
          </>
        )
      }
    >
      {most > 1 && (
        <div className="between">
          <span className="label">How many of the {most}</span>
          <Stepper value={qty} min={1} max={most} onChange={setQty} />
        </div>
      )}
      {req.reasons.length > 0 && (
        <div className="col">
          <span className="label">Reason</span>
          <div className="choices">
            {req.reasons.map((r) => (
              <button key={r} type="button" className={`choice${r === reason ? " on" : ""}`} onClick={() => setReason(r)}>
                {r}
              </button>
            ))}
          </div>
          {reason === "Other" && (
            <input className="input" autoFocus placeholder="Say why" value={other} onChange={(e) => setOther(e.target.value)} />
          )}
        </div>
      )}
      {needsPin && (
        <div className="col" style={{ alignItems: "center" }}>
          <span className="label">Manager PIN</span>
          <div style={{ width: 240 }}>
            <PinPad
              listen={reason !== "Other"}
              check={(pin) => {
                const m = staff.find((s) => s.pin === pin && s.role === "manager");
                if (!m || !reasonOk) return false;
                answer({ reason: finalReason, approvedBy: m.id, qty });
                return true;
              }}
            />
          </div>
        </div>
      )}
    </Modal>
  );
}
