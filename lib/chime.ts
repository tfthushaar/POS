import { useSyncExternalStore } from "react";

/**
 * A short two-note chime, made in the browser so there is no sound file to load.
 *
 * Phones and tablets only let a page make sound after someone has touched it, and only through a player that was
 * started by that touch. So one player is kept for the whole page and the first tap anywhere, usually the PIN, starts it.
 */

type Player = typeof AudioContext;

let player: AudioContext | null = null;
let allowed = false;
const watching = new Set<() => void>();

function start() {
  if (allowed) return;
  try {
    const Make: Player | undefined = window.AudioContext || (window as unknown as { webkitAudioContext: Player }).webkitAudioContext;
    if (!Make) return;
    player ??= new Make();
    const p = player;
    void p.resume().then(() => {
      if (allowed || p.state !== "running") return;
      allowed = true;
      for (const tell of watching) tell();
      void p.suspend();
    }, () => {});
  } catch {
    // No audio on this device; the screen still updates.
  }
}

if (typeof window !== "undefined") {
  for (const touch of ["click", "touchend", "keydown"]) window.addEventListener(touch, start, { capture: true, passive: true });
}

let rest: ReturnType<typeof setTimeout> | undefined;

export function chime() {
  const p = player;
  if (!p) return;
  // Awake only while it plays, so it costs no battery between orders.
  clearTimeout(rest);
  void p.resume().then(() => {
    if (p.state !== "running") return;
    [880, 1320].forEach((pitch, i) => {
      const note = p.createOscillator();
      const loud = p.createGain();
      note.type = "sine";
      note.frequency.value = pitch;
      const t = p.currentTime + i * 0.16;
      loud.gain.setValueAtTime(0.0001, t);
      loud.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      loud.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      note.connect(loud).connect(p.destination);
      note.start(t);
      note.stop(t + 0.32);
    });
    clearTimeout(rest);
    rest = setTimeout(() => void p.suspend(), 900);
  }, () => {});
}

const subscribe = (tell: () => void) => {
  watching.add(tell);
  return () => void watching.delete(tell);
};

/** Whether this page may make sound yet. False from opening until the first tap. */
export function useSoundAllowed() {
  return useSyncExternalStore(subscribe, () => allowed, () => true);
}
