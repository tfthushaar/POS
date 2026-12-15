import { BUILD } from "./sync-types";

// Tells the server's log when a screen breaks, so it can be put right without anyone having to describe it.
// Only what the code was doing: never an order, a guest or a name.

const told = new Set<string>();

export function report(e: unknown) {
  const error = e instanceof Error ? e : new Error(String(e));
  const what = `${error.name}: ${error.message}`.slice(0, 300);
  if (told.has(what) || told.size >= 5) return;
  told.add(what);
  const body = JSON.stringify({ what, where: (error.stack ?? "").slice(0, 2000), page: location.pathname.replace(/^\/g\/.*/, "/g"), build: BUILD });
  fetch("/api/problem", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
}

/** Also the failures that do not break a screen. */
export function watchProblems(): () => void {
  const failed = (e: ErrorEvent) => e.error && report(e.error);
  const refused = (e: PromiseRejectionEvent) => report(e.reason);
  window.addEventListener("error", failed);
  window.addEventListener("unhandledrejection", refused);
  return () => {
    window.removeEventListener("error", failed);
    window.removeEventListener("unhandledrejection", refused);
  };
}
