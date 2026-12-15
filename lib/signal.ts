/** Stops a request after `ms`, or when `outer` stops. Written out because older iPads lack AbortSignal.any. */
export function within(ms: number, outer?: AbortSignal): AbortSignal {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(new DOMException("Timed out", "TimeoutError")), ms);
  outer?.addEventListener("abort", () => {
    clearTimeout(t);
    c.abort();
  });
  if (outer?.aborted) c.abort();
  return c.signal;
}
