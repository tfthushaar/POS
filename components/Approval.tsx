"use client";

import { useState } from "react";
import { create } from "zustand";
import { usePos } from "@/lib/store";
import type { Staff } from "@/lib/types";
import PinPad from "./PinPad";
import { Modal } from "./ui";

export interface Approved {
  reason: string;
  approvedBy: string | null;
}

interface Request {
  title: string;
  detail?: string;
  reasons: string[];
  needManager: boolean;
  me: Staff;
  confirm?: boolean; // ask even when no reason or PIN is needed
  okLabel?: string;
  resolve: (r: Approved | null) => void;
}

const useApproval = create<{ req: Request | null }>(() => ({ req: null }));

/**
 * Asks for a reason and, when needed, a manager's PIN. Resolves to null if cancelled.
 * A manager doing the action approves it themselves.
 */
export function approve(opts: Omit<Request, "resolve">): Promise<Approved | null> {
  const selfApproved = !opts.needManager || opts.me.role === "manager";
  if (opts.reasons.length === 0 && selfApproved && !opts.confirm) {
    return Promise.resolve({ reason: "", approvedBy: opts.needManager ? opts.me.id : null });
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
  const needsPin = req.needManager && req.me.role !== "manager";
  const finalReason = reason === "Other" ? other.trim() : reason;
  const reasonOk = req.reasons.length === 0 || finalReason.length > 0;

  function done(r: Approved | null) {
    useApproval.setState({ req: null });
    req.resolve(r);
  }

  return (
    <Modal title={req.title} sub={req.detail} onClose={() => done(null)}>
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
      {needsPin ? (
        <div className="col" style={{ alignItems: "center" }}>
          <span className="label">Manager PIN</span>
          <div style={{ width: 240 }}>
            <PinPad
              listen={reason !== "Other"}
              check={(pin) => {
                const m = staff.find((s) => s.pin === pin && s.role === "manager");
                if (!m || !reasonOk) return false;
                done({ reason: finalReason, approvedBy: m.id });
                return true;
              }}
            />
          </div>
        </div>
      ) : (
        <div className="row">
          {/* Backing out is always a plain button beside going ahead, never only the small Close. */}
          <button className="btn lg" onClick={() => done(null)}>
            Cancel
          </button>
          <button
            className="btn primary lg grow"
            disabled={!reasonOk}
            onClick={() => done({ reason: finalReason, approvedBy: req.needManager ? req.me.id : null })}
          >
            {req.okLabel ?? "Confirm"}
          </button>
        </div>
      )}
    </Modal>
  );
}
