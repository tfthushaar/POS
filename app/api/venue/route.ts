import { AiError, clip, failure, ipOf, readJson, reply, sameSite } from "@/lib/ai-server";
import { DEMO } from "@/lib/mode";
import { allow, hasDb, usedUp } from "@/lib/server/db";
import { cookieFor, createVenue, devicesOf, filedDay, filedDays, isRecovery, joinVenue, makeCode, newRecovery, removeDevice, renameDevice, seatOf, streamed, type Seat } from "@/lib/server/venue";
import type { PosData } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const HOUR = 3600_000;

/** Is sync available, is this device linked, and (when asked) the days filed away. */
export async function GET(req: Request) {
  if (!hasDb()) return reply({ available: false, venue: null });
  try {
    const seat = await seatOf(req);
    const ask = new URL(req.url).searchParams;
    if (ask.has("days") || ask.has("day")) {
      if (!seat) return reply({ error: "This device is not linked." }, 401);
      const id = ask.get("day");
      return id ? streamed(await filedDay(seat.venue, id)) : reply(await filedDays(seat.venue));
    }
    return reply({ available: true, venue: seat?.venue ?? null });
  } catch (e) {
    return failure(e);
  }
}

type Body =
  | { do: "create"; name: string; device: string; data: PosData; version: number }
  | { do: "join"; code: string; device: string }
  | { do: "code" | "recovery" | "devices" | "leave" }
  | { do: "prove"; code: string }
  | { do: "rename"; id: string; name: string }
  | { do: "remove"; id: string };

export async function POST(req: Request) {
  if (!hasDb()) return reply({ error: "Linking devices is not set up on this server." }, 503);
  if (!sameSite(req)) return reply({ error: "Not allowed." }, 403);
  try {
    const body = await readJson<Body>(req, 4_200_000);
    const ip = ipOf(req);

    if (body.do === "create") {
      if (!(await allow(`create:${ip}`, 20, HOUR))) throw new AiError(429, "Too many tries. Wait an hour and try again.");
      const d = body.data as PosData | undefined;
      if (!d?.settings || !Array.isArray(d.orders) || !Array.isArray(d.staff) || !d.staff.length) throw new AiError(400, "Bad request.");
      // The public demo is for looking round the made-up restaurant, not for running a real one.
      if (DEMO && !d.settings.demo) throw new AiError(403, "This is a demo. It cannot be used to set up a restaurant.");
      const made = await createVenue(clip(body.name, 80) || "Restaurant", d, Number(body.version) || 0, clip(body.device, 60));
      return withCookie(req, made.token, { venue: made.venue, recovery: made.recovery });
    }

    if (body.do === "join") {
      // Six digits are easy to type, so guessing is slowed down: per address, and for everyone together. Only
      // wrong codes count, so a restaurant can link all its tablets one after the other.
      const limits: [string, number][] = [[`join:${ip}`, 10], ["join", 300]];
      for (const [key, max] of limits) if (await usedUp(key, max)) throw new AiError(429, "Too many wrong codes. Wait ten minutes and try again.");
      const made = await joinVenue(clip(body.code, 40), clip(body.device, 60));
      if (!made) {
        for (const [key, max] of limits) await allow(key, max, 10 * 60_000);
        throw new AiError(404, "That code is not right, or it has run out. Codes last ten minutes.");
      }
      return withCookie(req, made.token, { venue: made.venue });
    }

    const seat: Seat | null = await seatOf(req);
    if (!seat) return reply({ error: "This device is not linked." }, 401);
    switch (body.do) {
      case "code":
        return reply(await makeCode(seat));
      case "recovery":
        return reply({ recovery: await newRecovery(seat) });
      case "devices":
        return reply(await devicesOf(seat));
      case "prove":
        if (!(await allow(`prove:${seat.device}`, 10, HOUR))) throw new AiError(429, "Too many tries. Wait an hour and try again.");
        if (!(await isRecovery(seat, clip(body.code, 40)))) throw new AiError(400, "That is not the recovery code.");
        return reply({ ok: true });
      case "rename":
        await renameDevice(seat, String(body.id), clip(body.name, 60) || "Device");
        return reply(await devicesOf(seat));
      case "remove":
        await removeDevice(seat, String(body.id));
        return reply(await devicesOf(seat));
      case "leave":
        await removeDevice(seat, seat.device);
        return withCookie(req, null, { ok: true });
      default:
        throw new AiError(400, "Bad request.");
    }
  } catch (e) {
    return failure(e);
  }
}

function withCookie(req: Request, token: string | null, body: unknown): Response {
  const res = reply(body);
  res.headers.append("Set-Cookie", cookieFor(req, token));
  return res;
}
