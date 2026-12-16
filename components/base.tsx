"use client";

// Buttons, choices, dialogs, menus and messages. Nothing here reads the till's data, so guests' pages can use them too.

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { growFromTap, OUT, PHONE, selectAll, SHEET, useDragAway, useGlide, useLayer, useLeave, useMedia } from "./motion";

/* ---------- dialogs ---------- */

function pressMain(e: KeyboardEvent<HTMLElement>) {
  const box = e.target as HTMLInputElement;
  if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing || box.tagName !== "INPUT" || box.type === "checkbox") return;
  e.preventDefault();
  e.currentTarget.querySelector<HTMLButtonElement>(".modal-foot .btn.primary")?.click();
}

/**
 * A dialog in the middle of a large screen, or a sheet from the bottom of a phone that can be pulled down again.
 * The title and `foot`, where the main button goes, stay in view however long the middle is. It hangs from the
 * page itself rather than from where it was opened, so nothing about that place can squeeze or cover it.
 */
export function Modal(props: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  wide?: boolean;
  enter?: boolean; // a form: Enter in any of its boxes presses the main button, as people with a keyboard expect
  foot?: ReactNode;
  children?: ReactNode;
}) {
  const shade = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const title = useId();
  const phone = useMedia(PHONE);
  const pressed = useRef(false);
  useLayer(box, props.onClose);
  const drag = useDragAway(box, "down", props.onClose, phone);
  useLayoutEffect(() => {
    if (!matchMedia(PHONE).matches && box.current) growFromTap(box.current);
  }, []);
  useLeave(shade, (copy) => {
    const panel = copy.querySelector<HTMLElement>(".modal")!;
    const sheet = matchMedia(PHONE).matches;
    const time = { duration: sheet ? 220 : 130, easing: sheet ? SHEET : OUT, fill: "forwards" as const };
    return [
      copy.animate({ backgroundColor: "transparent" }, time),
      panel.animate(sheet ? { transform: "translateY(100%)" } : { transform: "scale(0.97)", opacity: 0 }, time),
    ];
  });
  return createPortal(
    <div
      ref={shade}
      className="shade"
      onPointerDown={(e) => {
        pressed.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressed.current && e.target === e.currentTarget) props.onClose();
      }}
    >
      <div ref={box} className={`modal${props.wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={props.enter ? pressMain : undefined}>
        <div className="modal-head" onPointerDown={drag}>
          <div className="grow">
            <h2 className="modal-title" id={title}>
              {props.title}
            </h2>
            {props.sub ? <div className="mute small">{props.sub}</div> : null}
          </div>
          <button type="button" className="btn ghost sm" onClick={props.onClose}>
            Close
          </button>
        </div>
        {props.children ? <div className="modal-body">{props.children}</div> : null}
        {props.foot ? <div className="modal-foot">{props.foot}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/** A list that slides in from the left when its button is pressed, and is out of the way the rest of the time. */
export function Side(props: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const shade = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const title = useId();
  useLayer(box, props.onClose);
  const drag = useDragAway(box, "left", props.onClose);
  useLeave(shade, (copy) => {
    const time = { duration: 200, easing: SHEET, fill: "forwards" as const };
    return [copy.animate({ backgroundColor: "transparent" }, time), copy.querySelector(".side")!.animate({ transform: "translateX(-100%)" }, time)];
  });
  return createPortal(
    <div ref={shade} className="shade from-left" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={box} className="side" role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onPointerDown={drag}>
        <div className="side-head">
          <div className="grow">
            <div className="modal-title" id={title}>
              {props.title}
            </div>
            {props.sub ? <div className="mute small">{props.sub}</div> : null}
          </div>
          <button type="button" className="btn ghost sm" onClick={props.onClose}>
            Close
          </button>
        </div>
        <div className="side-list">{props.children}</div>
        {props.foot ? <div className="side-foot">{props.foot}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/** Names the part that is open, and opens a sidebar with the others. */
export function Pick(props: { children: ReactNode; onClick: () => void; label?: string }) {
  return (
    <button type="button" className="btn pick" aria-haspopup="dialog" aria-label={props.label} onClick={props.onClick}>
      <span className="pick-text">{props.children}</span>
    </button>
  );
}

/* ---------- menus ---------- */

export interface MenuItem {
  label: ReactNode;
  note?: ReactNode;
  end?: ReactNode;
  disabled?: boolean;
  run: () => void;
}

/** A button with a short list behind it. The list grows out of the button that opened it, and goes back there. */
export function Menu(props: { label: ReactNode; className?: string; title?: string; items: MenuItem[] }) {
  const [open, setOpen] = useState<null | "tap" | "key">(null);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`btn pick ${props.className ?? ""}`}
        aria-haspopup="menu"
        aria-expanded={!!open}
        title={props.title}
        onClick={(e) => setOpen(e.detail === 0 ? "key" : "tap")}
      >
        <span className="pick-text">{props.label}</span>
      </button>
      {open && createPortal(<Pop from={button} keys={open === "key"} items={props.items} onClose={() => setOpen(null)} />, document.body)}
    </>
  );
}

function Pop({ from, items, keys, onClose }: { from: RefObject<HTMLButtonElement | null>; items: MenuItem[]; keys: boolean; onClose: () => void }) {
  const veil = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const r = from.current?.getBoundingClientRect();
    if (!el || !r) return;
    const edge = 8;
    const under = window.innerHeight - r.bottom;
    const below = under >= el.scrollHeight + 14 || under >= r.top;
    el.style.maxHeight = `${(below ? under : r.top) - 14}px`;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(edge, r.left + w > window.innerWidth - edge ? Math.min(r.right, window.innerWidth - edge) - w : r.left);
    el.style.left = `${left}px`;
    el.style.top = `${below ? r.bottom + 6 : r.top - 6 - h}px`;
    el.style.transformOrigin = `${Math.min(w, Math.max(0, r.left + r.width / 2 - left))}px ${below ? "top" : "bottom"}`;
    if (keys) el.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [from, keys]);
  useLayer(box, onClose);
  useLeave(veil, (copy) => [copy.querySelector(".pop")!.animate({ transform: "scale(0.97)", opacity: 0 }, { duration: 110, easing: OUT, fill: "forwards" })]);
  useEffect(() => {
    window.addEventListener("resize", onClose);
    return () => window.removeEventListener("resize", onClose);
  }, [onClose]);
  function onKeys(e: KeyboardEvent) {
    const list = [...box.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % list.length, ArrowUp: (at <= 0 ? list.length : at) - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    list[to]?.focus();
  }
  return (
    <div ref={veil} className="veil" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="pop" role="menu" tabIndex={-1} onKeyDown={onKeys}>
        {items.map((i, n) => (
          <button
            key={n}
            type="button"
            role="menuitem"
            disabled={i.disabled}
            onClick={() => {
              onClose();
              i.run();
            }}
          >
            <span className="grow">
              {i.label}
              {i.note ? <span className="mute small pop-note">{i.note}</span> : null}
            </span>
            {i.end}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- choices ---------- */

/** One of a few, all in view. The pill glides from the old choice to the new one. */
export function Seg<T extends string | number>(props: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  block?: boolean;
  label?: string;
}) {
  const ref = useGlide<HTMLDivElement>(`${props.value}/${props.options.length}`);
  const at = props.options.findIndex((o) => o.value === props.value);
  function onKeys(e: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const n = props.options.length;
    const to = (at + step + n) % n;
    props.onChange(props.options[to].value);
    ref.current?.querySelectorAll("button")[to]?.focus();
  }
  return (
    <div ref={ref} className={`seg glide${props.block ? " block" : ""}`} role="radiogroup" aria-label={props.label} onKeyDown={onKeys}>
      {props.options.map((o, i) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={i === at}
          tabIndex={i === Math.max(0, at) ? 0 : -1}
          className={i === at ? "on" : ""}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A choice that is saved with the rest of a form. For one that takes effect at once, use Toggle. */
export function Check(props: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" className="box" checked={props.on} onChange={(e) => props.onChange(e.target.checked)} />
      <span>{props.children}</span>
    </label>
  );
}

/** On or off, at once. The knob stretches as it slides over and lands round. */
export function Toggle(props: { on: boolean; onChange: (v: boolean) => void; children?: ReactNode; note?: ReactNode; label?: string }) {
  return (
    <label className="toggle">
      {(props.children || props.note) && (
        <span className="toggle-text">
          {props.children}
          {props.note ? <span className="mute small">{props.note}</span> : null}
        </span>
      )}
      <input type="checkbox" role="switch" className="switch" aria-label={props.label} checked={props.on} onChange={(e) => props.onChange(e.target.checked)} />
    </label>
  );
}

/** A number changed by one at a time, in one look wherever there is one. */
export function Stepper(props: { value: number; onChange: (n: number) => void; min?: number; max?: number; less?: string; more?: string; moreOff?: boolean; tall?: boolean }) {
  const { value, onChange, min = 0, max = 999 } = props;
  return (
    <div className={`stepper${props.tall ? " tall" : ""}`}>
      <button type="button" aria-label={props.less ?? "One less"} disabled={value <= min} onClick={() => onChange(value - 1)}>
        &minus;
      </button>
      <span className="num">{value}</span>
      <button type="button" aria-label={props.more ?? "One more"} disabled={value >= max || props.moreOff} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

/** `group` is for a row of buttons: inside a label, tapping the words would press the first of them. */
export function Field(props: { label: ReactNode; children: ReactNode; className?: string; hint?: ReactNode; group?: boolean }) {
  const id = useId();
  const inside = (
    <>
      <span className="label" id={props.group ? id : undefined}>
        {props.label}
      </span>
      {props.children}
      {props.hint ? <span className="mute small">{props.hint}</span> : null}
    </>
  );
  const className = `field ${props.className ?? ""}`;
  return props.group ? (
    <div className={className} role="group" aria-labelledby={id}>
      {inside}
    </div>
  ) : (
    <label className={className}>{inside}</label>
  );
}

/** One matter in Setup. On a large screen what it is about stands on the left of what can be chosen. */
export function Group(props: { title: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="group">
      <div className="group-head">
        <h2 className="h2">{props.title}</h2>
        {props.note ? <div className="mute small">{props.note}</div> : null}
      </div>
      <div className="group-body">{props.children}</div>
    </section>
  );
}

/* ---------- hold to confirm ---------- */

/**
 * For what cannot be undone. The button fills while it is held and acts when it is full; letting go early does
 * nothing. The longer it takes to put right, the longer the hold. Space and Enter can be held as well, and a screen
 * reader, which cannot hold, is asked to press a second time instead.
 */
export function HoldButton(props: { onHold: () => void; ms?: number; className?: string; disabled?: boolean; title?: string; children: ReactNode }) {
  const ms = props.ms ?? 900;
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const run = useRef(props.onHold);
  run.current = props.onHold;
  const [asked, setAsked] = useState(false);
  const read = useRef(false); // pressed by a screen reader, whose touch has no size
  const byKey = useRef(false);

  function stop() {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (button.current) delete button.current.dataset.held;
  }
  function begin(key: boolean) {
    if (timer.current || !button.current) return;
    byKey.current = key;
    button.current.dataset.held = "";
    timer.current = setTimeout(() => {
      stop();
      navigator.vibrate?.(12);
      run.current();
    }, ms);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (props.disabled) stop();
  }, [props.disabled]);
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => setAsked(false), 5000);
    return () => clearTimeout(t);
  }, [asked]);

  const says = asked ? "Press again to confirm" : props.children;
  const holds = (key: string) => key === " " || key === "Enter";
  return (
    <button
      ref={button}
      type="button"
      className={`hold ${props.className ?? "btn"}`}
      style={{ "--hold": `${ms}ms` } as CSSProperties}
      disabled={props.disabled}
      title={props.title}
      onPointerDown={(e) => {
        read.current = e.width === 0 && e.height === 0;
        if (e.button === 0) begin(false);
      }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) stop();
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onBlur={() => byKey.current && stop()} // Safari takes the focus off a button as it is clicked, which is no reason to stop
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!holds(e.key)) return;
        e.preventDefault();
        if (!e.repeat) begin(true);
      }}
      onKeyUp={(e) => {
        if (!holds(e.key)) return;
        e.preventDefault();
        stop();
      }}
      onClick={(e) => {
        if (e.detail !== 0 && !read.current) return;
        if (asked) run.current();
        setAsked(!asked);
      }}
    >
      <span>{says}</span>
      <span className="hold-fill" aria-hidden="true">
        <span>{says}</span>
      </span>
    </button>
  );
}

/* ---------- search ---------- */

/**
 * A search box that keeps to its place beside its neighbours. On a narrow screen it opens over the whole row when
 * it is touched, and goes back when it is done with.
 */
export function Finder(props: {
  q: string;
  setQ: (q: string) => void;
  label: string; // in full, once there is room for it
  short?: string;
  before?: ReactNode;
  after?: ReactNode;
  onEnter?: () => void;
  input?: RefObject<HTMLInputElement | null>;
}) {
  const own = useRef<HTMLInputElement>(null);
  const input = props.input ?? own;
  const row = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(false);
  const open = focus || !!props.q;

  useLayoutEffect(() => {
    const r = row.current;
    const s = slot.current;
    if (!r || !s) return;
    const place = () => {
      r.style.setProperty("--sl", `${s.offsetLeft}px`);
      r.style.setProperty("--sr", `${r.clientWidth - s.offsetLeft - s.offsetWidth}px`);
    };
    place();
    const look = new ResizeObserver(place);
    look.observe(r);
    look.observe(s);
    return () => look.disconnect();
  }, []);

  function done() {
    props.setQ("");
    input.current?.blur();
  }

  return (
    <div className="finder">
      <div ref={row} className="finder-row" data-open={open || undefined} data-q={props.q ? "" : undefined}>
        {props.before ? <div className="finder-side">{props.before}</div> : null}
        <div ref={slot} className="finder-slot" />
        {props.after ? <div className="finder-side">{props.after}</div> : null}
        <div className="finder-box">
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            aria-label={props.label}
            placeholder={open ? props.label : (props.short ?? props.label)}
            value={props.q}
            onChange={(e) => props.setQ(e.target.value)}
            onFocus={(e) => {
              setFocus(true);
              selectAll(e); // what was searched for last gives way to the next thing typed
            }}
            onBlur={() => setFocus(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter") props.onEnter?.();
              if (e.key === "Escape") done();
            }}
          />
          {/* Pressing it must not take the focus away first, or it would be gone before the press lands. */}
          <button type="button" className="btn ghost sm finder-end" tabIndex={open ? 0 : -1} aria-hidden={!open} onMouseDown={(e) => e.preventDefault()} onClick={done}>
            {props.q ? "Clear" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- messages ---------- */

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

/** A short message at the edge of the screen, with an optional button such as Undo. */
export const toast = (text: string, action?: ToastAction) => useToast.getState().show(text, action);

export function ToastHost() {
  const text = useToast((s) => s.text);
  return text ? <Toast key={text} text={text} /> : null;
}

function Toast({ text }: { text: string }) {
  const { action, hide } = useToast();
  const box = useRef<HTMLDivElement>(null);
  useLeave(box, (copy) => [copy.animate({ opacity: 0 }, { duration: 140, easing: "ease-out", fill: "forwards" })]);
  return (
    <div ref={box} className="toast">
      <div className="toast-in" role="status">
        <span>{text}</span>
        {action && (
          <button
            type="button"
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
    </div>
  );
}
