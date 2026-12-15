import type { Op } from "./rules";
import type { PosData } from "./types";

// What devices and the server say to each other.

/** Changes with every release. Devices on an older one are offered the new version. */
export const BUILD = process.env.NEXT_PUBLIC_BUILD ?? "dev";

export interface SyncRequest {
  since: number; // the last action this device has
  ops: Op[]; // what was done here and not yet sent
  full?: boolean; // send everything, not just what is new
}

export interface SyncReply {
  now: number;
  build: string;
  ops: { seq: number; op: Op }[];
  /** Where each action that was sent ended up in the list. */
  places: Record<string, number>;
  /** Actions the server could not accept. They will never be, so the device lets go of them. */
  refused: string[];
  /** Everything, as of `seq`. Sent when asked for, or when the device is too far behind to catch up step by step. */
  full?: { seq: number; version: number; data: PosData };
}
