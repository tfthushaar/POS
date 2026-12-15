import { failure, readJson, reply, sameSite } from "@/lib/ai-server";
import { DATA_VERSION } from "@/lib/migrate";
import type { Op } from "@/lib/rules";
import { BUILD, type SyncReply, type SyncRequest } from "@/lib/sync-types";
import { hasDb } from "@/lib/server/db";
import { append, opsSince, readOp, seatOf, standing, waitFor, streamed } from "@/lib/server/venue";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HOLD = 25_000;
const TOO_FAR = 1_500;

const base = (): SyncReply => ({ now: Date.now(), build: BUILD, ops: [], places: {}, refused: [] });

/** The oldest actions are cleared away in time. A device that has been off for that long cannot go step by step. */
const gap = (out: SyncReply, since: number) => out.ops.length > 0 && out.ops[0].seq !== since + 1;

async function everything(venue: string, out: SyncReply): Promise<Response> {
  const all = await standing(venue);
  if (!all) return reply({ error: "This restaurant could not be found." }, 401);
  return streamed({ ...out, now: Date.now(), ops: [], full: { seq: all.seq, version: DATA_VERSION, data: all.data } } satisfies SyncReply);
}

/** Sends what was done on this device and returns everything it has not seen yet. */
export async function POST(req: Request) {
  if (!hasDb()) return reply({ error: "Sync is not set up." }, 503);
  if (!sameSite(req)) return reply({ error: "Not allowed." }, 403);
  try {
    const seat = await seatOf(req);
    if (!seat) return reply({ error: "This device is not linked." }, 401);
    const body = await readJson<SyncRequest>(req, 4_000_000);
    const out = base();
    const good: Op[] = [];
    for (const raw of (Array.isArray(body.ops) ? body.ops : []).slice(0, 200)) {
      const op = readOp(raw);
      if (op) good.push(op);
      else if (typeof (raw as Op | null)?.id === "string") out.refused.push((raw as Op).id);
    }
    if (good.length) out.places = await append(seat.venue, seat.device, good);
    const since = Number.isFinite(body.since) ? body.since : 0;
    const newest = Math.max(0, ...Object.values(out.places));
    if (body.full || newest - since > TOO_FAR) return await everything(seat.venue, out);
    out.ops = await opsSince(seat.venue, since);
    if (gap(out, since)) return await everything(seat.venue, out);
    // Keeps the stored copy fresh without making anyone wait for it.
    if (newest && newest % 50 === 0) await standing(seat.venue);
    return reply(out);
  } catch (e) {
    return failure(e);
  }
}

/** Waits until something new happens in the restaurant, and returns it. Empty after 25 seconds of quiet. */
export async function GET(req: Request) {
  if (!hasDb()) return reply({ error: "Sync is not set up." }, 503);
  try {
    const seat = await seatOf(req);
    if (!seat) return reply({ error: "This device is not linked." }, 401);
    const since = Math.max(0, Number(new URL(req.url).searchParams.get("since")) || 0);
    const out = base();
    if (await waitFor(seat.venue, since, HOLD, req.signal, seat.device)) out.ops = await opsSince(seat.venue, since);
    else if (!(await seatOf(req))) return reply({ error: "This device is not linked." }, 401);
    if (gap(out, since)) return await everything(seat.venue, out);
    return reply({ ...out, now: Date.now() });
  } catch (e) {
    return failure(e);
  }
}
