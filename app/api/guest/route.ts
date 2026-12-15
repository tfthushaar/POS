import { AiError, failure, ipOf, readJson, reply, sameSite } from "@/lib/ai-server";
import { guestView, readAsk } from "@/lib/guest";
import type { Op } from "@/lib/rules";
import { allow, hasDb } from "@/lib/server/db";
import { append, standing } from "@/lib/server/venue";
import type { PosData } from "@/lib/types";

// Guests' phones. No sign-in: the link from the QR code says which restaurant and table. What comes out is
// chosen in lib/guest.ts, and the only things that can be done are to ask for an order and to call staff.

export const dynamic = "force-dynamic";
export const maxDuration = 15;

const venueId = (v: unknown) => (typeof v === "string" && /^[a-z0-9]{8}$/.test(v) ? v : null);
const NOT_HERE = "This code does not work any more. Ask a member of staff.";

async function restaurant(v: unknown): Promise<{ venue: string; data: PosData }> {
  const venue = hasDb() ? venueId(v) : null;
  const now = venue ? await standing(venue) : null;
  if (!venue || !now) throw new AiError(404, NOT_HERE);
  return { venue, data: now.data };
}

export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const { data } = await restaurant(q.get("v"));
    const ids = (q.get("o") ?? "").split(",").filter(Boolean).slice(0, 20);
    const view = guestView(data, q.get("t") || null, ids, Date.now());
    if (!view) throw new AiError(404, NOT_HERE);
    return reply(view);
  } catch (e) {
    return failure(e);
  }
}

interface Body {
  do: "order" | "call";
  v: string;
  t: string | null;
  o: string[]; // orders this phone is following, so the answer can say where they are
  order?: unknown;
  kind?: "help" | "bill";
}

export async function POST(req: Request) {
  if (!sameSite(req)) return reply({ error: "Not allowed." }, 403);
  try {
    const body = await readJson<Body>(req, 40_000);
    const { venue, data } = await restaurant(body.v);
    const now = Date.now();
    const table = typeof body.t === "string" && body.t ? body.t : null;
    const ids = (Array.isArray(body.o) ? body.o : []).filter((x): x is string => typeof x === "string").slice(0, 20);

    // Everyone in the room shares one internet address, so tables are counted one by one, not by address.
    const who = table && data.tables.some((t) => t.id === table) ? `guest:${venue}:${table}` : `guest:${venue}:${ipOf(req)}`;
    if (!(await allow(who, 20, 10 * 60_000)) || !(await allow(`guest:${venue}`, 400, 10 * 60_000))) throw new AiError(429, "That is a lot at once. Please ask a member of staff.");

    let op: Op;
    if (body.do === "order") {
      const asked = readAsk(data, { ...(body.order as object), tableId: table }, now);
      if ("error" in asked) throw new AiError(409, asked.error);
      // The order's own id is the action's id too: sent twice over a bad connection, it still counts once.
      op = { id: asked.ok.id, at: now, kind: "guestOrder", args: [asked.ok] };
      ids.push(asked.ok.id);
    } else if (body.do === "call" && (body.kind === "help" || body.kind === "bill")) {
      if (!table || !data.settings.guestTables || !data.currentDayId) throw new AiError(409, "Please ask a member of staff.");
      op = { id: `call-${crypto.randomUUID()}`, at: now, kind: "guestCall", args: [table, body.kind] };
    } else {
      throw new AiError(400, "Bad request.");
    }
    await append(venue, "guest", [op]);
    const after = (await standing(venue))!;
    return reply(guestView(after.data, table, ids, Date.now()));
  } catch (e) {
    return failure(e);
  }
}
