// One clock for every device. A tablet whose own clock is wrong still shows the right kitchen times,
// because each answer from the server says what the time is.

let offset = 0;

export function now(): number {
  return Date.now() + offset;
}

/** The moment someone means by a time like "19:30". Said in the evening, a time long gone today is tomorrow's: just after midnight, or breakfast. */
export function timeMeant(hhmm: string): number | null {
  const at = timeOn(now(), hhmm);
  return at !== null && at < now() - 12 * 3600_000 ? timeOn(now(), hhmm, 1) : at;
}

/** "19:30" on the day that `day` falls in, or so many days after it. */
export function timeOn(day: number, hhmm: string, later = 0): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const d = new Date(day);
  d.setDate(d.getDate() + later);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d.getTime();
}

/** A moment as a time box wants it: "19:30". */
export const hhmm = (at: number) => new Date(at).toTimeString().slice(0, 5);

/** Small differences are just the time the answer took to arrive, so only a real one is corrected. */
export function setServerTime(server: number) {
  const gap = server - Date.now();
  offset = Math.abs(gap) > 3_000 ? gap : 0;
}
