import { DEMO_IDLE_MS } from "./mode";
import type { PosData } from "./types";

const QUARTER = 15 * 60_000;

/**
 * The made-up evening waits while nobody is there. Whoever comes back after lunch finds it as they left it, with
 * the food twelve minutes in the kitchen and not four hours: everything that has happened moves on by as long as
 * they were away. What they changed is kept, and when the demo ends stays as it was.
 */
export function pickUp(d: PosData, now: number): PosData {
  const text = JSON.stringify(d);
  const times = (f: (at: number) => number): PosData => JSON.parse(text, (key, v) => (typeof v === "number" && v > 1e12 && key !== "demoEnds" ? f(v) : v));
  // Times on the minute were chosen by a person, such as a booking. The others are when something happened.
  const chosen = (at: number) => at % 60_000 === 0;

  let last = 0;
  times((at) => {
    if (at <= now && !chosen(at)) last = Math.max(last, at);
    return at;
  });
  const away = now - last;
  if (!last || away < DEMO_IDLE_MS) return d;

  return times((at) => {
    if (!chosen(at)) return at + away;
    if (at > now) return at; // still to come
    return (at > last ? Math.ceil((at + away) / QUARTER) : Math.floor((at + away) / QUARTER)) * QUARTER;
  });
}
