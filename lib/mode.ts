/**
 * Set on the public demo only. A new visitor lands in a busy made-up restaurant instead of the set-up
 * questions. It is for looking, not for trading: nobody can set up a restaurant of their own there, and the
 * made-up one starts again from the beginning before the next day. Without this, it is the real thing.
 */
export const DEMO = process.env.NEXT_PUBLIC_DEMO === "1";

/** How long a made-up restaurant lasts: in one browser, and once other devices have been linked to it. */
export const DEMO_MS = 12 * 3600_000;
export const DEMO_LINKED_MS = 24 * 3600_000;

/** How long its evening goes on by itself with nobody touching it. After that it waits for them. */
export const DEMO_IDLE_MS = 15 * 60_000;
