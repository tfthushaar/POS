"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { create } from "zustand";
import { money, type MoneyFmt } from "@/lib/money";
import { usePos } from "@/lib/store";

// Open modals, newest last. Escape closes only the newest one.
const modalStack: symbol[] = [];

export function Modal(props: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const me = Symbol("modal");
    modalStack.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && modalStack[modalStack.length - 1] === me) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      modalStack.splice(modalStack.indexOf(me), 1);
    };
  }, []);
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className={`modal${props.wide ? " wide" : ""}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h2" style={{ fontSize: 17 }}>
              {props.title}
            </h2>
            {props.sub ? <div className="mute small">{props.sub}</div> : null}
          </div>
          <button className="btn ghost sm" onClick={props.onClose}>
            Close
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

export function Seg<T extends string | number>(props: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  block?: boolean;
}) {
  return (
    <div className={`seg${props.block ? " block" : ""}`} role="radiogroup">
      {props.options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === props.value}
          className={o.value === props.value ? "on" : ""}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Check(props: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={props.on}
        onChange={(e) => props.onChange(e.target.checked)}
        style={{ position: "absolute", opacity: 0, pointerEvents: "none" }}
      />
      <span className={`box${props.on ? " on" : ""}`} />
      <span>{props.children}</span>
    </label>
  );
}

export function Field(props: { label: ReactNode; children: ReactNode; className?: string; hint?: ReactNode }) {
  return (
    <label className={`field ${props.className ?? ""}`}>
      <span className="label">{props.label}</span>
      {props.children}
      {props.hint ? <span className="faint small">{props.hint}</span> : null}
    </label>
  );
}

/* toast */

interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastState {
  text: string | null;
  action: ToastAction | null;
  show(text: string, action?: ToastAction): void;
  hide(): void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useToast = create<ToastState>((set) => ({
  text: null,
  action: null,
  show(text, action) {
    set({ text, action: action ?? null });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ text: null, action: null }), action ? 5000 : 2600);
  },
  hide() {
    clearTimeout(toastTimer);
    set({ text: null, action: null });
  },
}));

/** A short message at the bottom of the screen, with an optional button such as Undo. */
export const toast = (text: string, action?: ToastAction) => useToast.getState().show(text, action);

export function ToastHost() {
  const { text, action, hide } = useToast();
  if (!text) return null;
  return (
    <div className="toast" role="status">
      <span>{text}</span>
      {action && (
        <button
          className="toast-act"
          onClick={() => {
            action.run();
            hide();
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

/* money */

export function useFmt(): MoneyFmt {
  const currency = usePos((s) => s.settings.currency);
  const locale = usePos((s) => s.settings.locale);
  return { currency, locale };
}

export function useMoney(): (minor: number) => string {
  const fmt = useFmt();
  return (minor: number) => money(minor, fmt);
}
