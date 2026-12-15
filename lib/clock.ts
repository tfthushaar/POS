// One clock for every device. A tablet whose own clock is wrong still shows the right kitchen times,
// because each answer from the server says what the time is.

let offset = 0;

export function now(): number {
  return Date.now() + offset;
}

/** Small differences are just the time the answer took to arrive, so only a real one is corrected. */
export function setServerTime(server: number) {
  const gap = server - Date.now();
  offset = Math.abs(gap) > 3_000 ? gap : 0;
}
