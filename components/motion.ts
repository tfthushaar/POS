"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointer, type RefObject } from "react";

// How things move, and how whatever lies on top of the page behaves. The rules, in one place:
// movement says where something came from or went, it is over before anyone waits for it, and a person who
// has asked their device for less movement gets none. What people do a hundred times a day does not move at all.

type Box = RefObject<HTMLElement | null>;

/** A phone held upright. The same words are used in globals.css. */
export const PHONE = "(max-width: 559px), (max-width: 699px) and (min-height: 501px)";
/** Room for a list with what was picked from it alongside. */
export const WIDE = "(min-width: 1080px) and (min-height: 501px)";

export function useMedia(query: string): boolean {
  const listen = useCallback(
    (tell: () => void) => {
      const m = matchMedia(query);
      m.addEventListener("change", tell);
      return () => m.removeEventListener("change", tell);
    },
    [query],
  );
  return useSyncExternalStore(
    listen,
    () => matchMedia(query).matches,
    () => false,
  );
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True with a mouse or a keyboard at hand. On a touch screen, jumping into a text box would throw the keyboard up. */
export const typing = () => typeof window !== "undefined" && matchMedia("(pointer: fine)").matches;

/**
 * For a box's `onFocus`: selects what it holds, so the next thing typed replaces it. Safari puts the cursor back when
 * the press that led here ends, so for a press it is done again at that moment and Safari is kept from undoing it.
 */
export function selectAll(e: { currentTarget: HTMLInputElement }) {
  const box = e.currentTarget;
  box.select();
  if (!box.matches(":active")) return; // reached with the keyboard
  const again = (up: Event) => {
    up.preventDefault();
    box.select();
  };
  box.addEventListener("mouseup", again, { once: true });
  box.addEventListener("blur", () => box.removeEventListener("mouseup", again), { once: true });
}

/* ---------- where the last tap was ---------- */

const CAN_FOCUS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

const last = { x: 0, y: 0, at: -1e9, key: false, on: null as Element | null };
if (typeof window !== "undefined") {
  const seen = (e: PointerEvent) => {
    last.x = e.clientX;
    last.y = e.clientY;
    last.at = performance.now();
    last.key = false;
    last.on = e.target instanceof Element ? e.target.closest(CAN_FOCUS) : null;
  };
  window.addEventListener("pointerdown", seen, { capture: true, passive: true });
  window.addEventListener("pointerup", seen, { capture: true, passive: true });
  window.addEventListener("keydown", () => (last.key = true), { capture: true, passive: true });
}

/** Makes a dialog grow out of the place that was tapped, or out of its middle when nothing was. */
export function growFromTap(el: HTMLElement) {
  if (performance.now() - last.at > 600) return;
  const r = el.getBoundingClientRect();
  const left = r.left + r.width / 2 - el.offsetWidth / 2;
  const top = r.top + r.height / 2 - el.offsetHeight / 2;
  el.style.transformOrigin = `${last.x - left}px ${last.y - top}px`;
}

/* ---------- what is on top ---------- */

interface Layer {
  box: HTMLElement;
  close: () => void;
}
const layers: Layer[] = [];

/** True while a dialog, menu or sidebar is open. */
export const layered = () => layers.length > 0;

/** What opened the next layer. Safari gives a clicked button no focus, so there it is the button just pressed. */
function opened(): Element | null {
  const at = document.activeElement;
  return at && at !== document.body ? at : performance.now() - last.at < 1000 ? last.on : null;
}

function onKey(e: KeyboardEvent) {
  const top = layers[layers.length - 1];
  if (!top || e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    top.close();
    return;
  }
  if (e.key !== "Tab") return;
  const stops = [...top.box.querySelectorAll<HTMLElement>(CAN_FOCUS)].filter((x) => x.tabIndex >= 0 && x.getClientRects().length > 0 && getComputedStyle(x).visibility !== "hidden");
  const first = stops[0];
  const final = stops[stops.length - 1];
  const now = document.activeElement;
  if (!first) e.preventDefault();
  else if (e.shiftKey && (now === first || now === top.box || !top.box.contains(now))) {
    e.preventDefault();
    final.focus();
  } else if (!e.shiftKey && (now === final || !top.box.contains(now))) {
    e.preventDefault();
    first.focus();
  }
}

/** The page behind does not scroll while something lies over it, and does not jump sideways either. */
function hold(on: boolean) {
  const root = document.documentElement;
  if (on) root.style.setProperty("--gone-bar", `${window.innerWidth - root.clientWidth}px`);
  root.classList.toggle("layered", on);
}

type Watcher = { onclose: (() => void) | null; destroy(): void };

/**
 * Puts a box on top of the page: Escape and Android's back button close the newest one only, Tab stays inside it,
 * and someone using a keyboard is returned to where they were.
 */
export function useLayer(box: Box, close: () => void, on = true) {
  const now = useRef(close);
  now.current = close;
  // Read while drawing, because a text box inside may take the focus before the effect below runs.
  const [opener] = useState(() => (typeof document === "undefined" ? null : opened()));
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const from = (el.contains(document.activeElement) ? opener : opened()) as HTMLElement | null;
    const me: Layer = { box: el, close: () => now.current() };
    if (!layers.length) {
      window.addEventListener("keydown", onKey, true);
      hold(true);
    }
    layers.push(me);
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });

    const Watch = (window as unknown as { CloseWatcher?: new () => Watcher }).CloseWatcher;
    let watcher: Watcher | null = null;
    const watch = () => {
      if (!Watch || !layers.includes(me) || !matchMedia("(pointer: coarse)").matches) return;
      watcher = new Watch();
      watcher.onclose = () => {
        watcher = null;
        if (layers[layers.length - 1] === me) me.close();
        setTimeout(watch); // it may still be open, when there was a step to go back to
      };
    };
    watch();

    return () => {
      layers.splice(layers.indexOf(me), 1);
      watcher?.destroy();
      if (!layers.length) {
        window.removeEventListener("keydown", onKey, true);
        hold(false);
      }
      if (last.key && from?.isConnected) from.focus({ preventScroll: true });
    };
  }, [box, on, opener]);
}

/* ---------- leaving ---------- */

/**
 * Plays the way out. React takes a closed dialog away at once, whoever closed it, so a still copy of it does the
 * leaving. Nothing in the copy can be tapped or read out.
 */
export function useLeave(box: Box, out: (copy: HTMLElement) => Animation[]) {
  const play = useRef(out);
  play.current = out;
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      const home = el?.parentElement;
      if (!el || !home || calm()) return;
      const scrolled = [...el.querySelectorAll<HTMLElement>("*")].filter((x) => x.scrollTop > 0).map((x) => [x, x.scrollTop] as const);
      queueMicrotask(() => {
        if (el.isConnected || !home.isConnected) return;
        const copy = el.cloneNode(true) as HTMLElement;
        const was = [...el.querySelectorAll<HTMLElement>("*")];
        const is = [...copy.querySelectorAll<HTMLElement>("*")];
        was.forEach((x, i) => {
          const y = is[i];
          y.removeAttribute("id");
          if (x instanceof HTMLTextAreaElement || x instanceof HTMLInputElement || x instanceof HTMLSelectElement) (y as HTMLInputElement).value = x.value;
          if (x instanceof HTMLCanvasElement) (y as HTMLCanvasElement).getContext("2d")?.drawImage(x, 0, 0);
        });
        copy.inert = true;
        copy.setAttribute("aria-hidden", "true");
        copy.dataset.leaving = "";
        home.insertBefore(copy, home.firstChild); // under whatever has just opened
        for (const [x, top] of scrolled) is[was.indexOf(x)].scrollTop = top;
        const gone = () => copy.remove();
        Promise.all(play.current(copy).map((a) => a.finished)).then(gone, gone);
      });
    };
  }, [box]);
}

export const OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
export const SHEET = "cubic-bezier(0.32, 0.72, 0, 1)";

/* ---------- dragging something away ---------- */

/** Lets a finger pull a sheet down, or a sidebar to the left, and lets go of it when that was not far enough. */
export function useDragAway(box: Box, way: "down" | "left", close: () => void, on = true) {
  const now = useRef(close);
  now.current = close;
  return (e: ReactPointer) => {
    const el = box.current;
    if (!on || !el || e.pointerType === "mouse" || !e.isPrimary) return;
    const from = { x: e.clientX, y: e.clientY };
    let live = false;
    let far = 0;
    let before = { far: 0, at: e.timeStamp };
    let speed = 0;
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      const along = way === "down" ? m.clientY - from.y : from.x - m.clientX;
      const across = Math.abs(way === "down" ? m.clientX - from.x : m.clientY - from.y);
      if (!live) {
        if (across > 10 && across > Math.abs(along)) return stop();
        if (along < 6) return;
        live = true;
        el.style.transition = "none";
      }
      far = Math.max(0, along - 6);
      if (m.timeStamp > before.at) speed = (far - before.far) / (m.timeStamp - before.at);
      before = { far, at: m.timeStamp };
      el.style.transform = way === "down" ? `translateY(${far}px)` : `translateX(${-far}px)`;
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== e.pointerId) return;
      stop();
      if (!live) return;
      const size = way === "down" ? el.offsetHeight : el.offsetWidth;
      const rest = () => {
        el.style.transform = "";
        el.style.transition = "";
      };
      if (u.type === "pointerup" && (speed > 0.4 || far > size * 0.3)) {
        now.current();
        // A sheet that stays in the page glides on from here by itself.
        requestAnimationFrame(rest);
      } else {
        const at = el.style.transform;
        rest();
        el.animate([{ transform: at }, { transform: "none" }], { duration: 220, easing: OUT });
      }
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
}

/* ---------- the pill that glides ---------- */

/**
 * Marks the chosen one of a row of choices with a pill that slides over to the next. The edge in front runs ahead
 * and the one behind catches up, so the eye is carried across. The box needs the class `glide`, the chosen one `on`.
 */
export function useGlide<T extends HTMLElement>(at: unknown): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const on = box.querySelector<HTMLElement>(".on");
    const place = () => {
      if (!on) {
        box.dataset.glide = "none";
        return;
      }
      const edges: [string, number][] = [
        ["--gl", on.offsetLeft],
        ["--gr", box.clientWidth - on.offsetLeft - on.offsetWidth],
        ["--gt", on.offsetTop],
        ["--gb", box.clientHeight - on.offsetTop - on.offsetHeight],
      ];
      const was = edges.map(([k]) => parseFloat(box.style.getPropertyValue(k)));
      if (box.dataset.glide === "on" && edges.every(([, v], i) => Math.abs(v - was[i]) < 0.5)) return;
      // The first time, and when the row itself changes size, it is simply there.
      const resized = box.dataset.size !== `${box.clientWidth}x${box.clientHeight}`;
      if (box.dataset.glide !== "on" || resized) box.dataset.still = "";
      else {
        delete box.dataset.still;
        box.dataset.way = edges[0][1] + edges[2][1] >= was[0] + was[2] ? "on" : "back";
      }
      box.dataset.size = `${box.clientWidth}x${box.clientHeight}`;
      for (const [k, v] of edges) box.style.setProperty(k, `${v}px`);
      box.dataset.glide = "on";
    };
    place();
    const look = new ResizeObserver(place);
    look.observe(box);
    if (on) look.observe(on);
    return () => look.disconnect();
  }, [at]);
  return ref;
}

/* ---------- which part of a long list is on screen ---------- */

/** Follows the scroll through parts whose elements have the id `s-<id>`, and jumps to one when asked. */
export function useSpy(ids: string[], scroller: Box | null): [string, (id: string) => void] {
  const key = ids.join("\n");
  const [at, setAt] = useState(ids[0] ?? "");
  // After a jump the part that was asked for stays chosen, even when the list is too short to bring it to the top.
  const asked = useRef(false);
  useEffect(() => {
    const box = scroller?.current ?? null;
    if (scroller && !box) return;
    const list = key.split("\n");
    const from: HTMLElement | Window = box ?? window;
    const look = () => {
      if (asked.current) return;
      const line = (box ? box.getBoundingClientRect().top : 0) + 80;
      let now = list[0];
      for (const id of list) {
        const top = document.getElementById(`s-${id}`)?.getBoundingClientRect().top;
        if (top !== undefined && top <= line) now = id;
      }
      setAt(now);
    };
    const free = () => {
      asked.current = false;
    };
    const ways = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    from.addEventListener("scroll", look, { passive: true });
    for (const w of ways) from.addEventListener(w, free, { passive: true });
    look();
    return () => {
      from.removeEventListener("scroll", look);
      for (const w of ways) from.removeEventListener(w, free);
    };
  }, [key, scroller]);
  const jump = (id: string) => {
    const el = document.getElementById(`s-${id}`);
    if (!el) return;
    asked.current = true;
    setAt(id);
    const box = scroller?.current;
    // On the till this is done all day, so it is instant. A guest does it twice, and is shown the way.
    if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    else el.scrollIntoView({ behavior: calm() ? "auto" : "smooth" });
  };
  return [at, jump];
}
