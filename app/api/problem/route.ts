import { clip, failure, ipOf, readJson, reply, sameSite } from "@/lib/ai-server";

const lately = new Map<string, { n: number; until: number }>();

/** Writes a screen's error to the server's log. */
export async function POST(req: Request) {
  if (!sameSite(req)) return reply({ error: "Not allowed." }, 403);
  const ip = ipOf(req);
  const now = Date.now();
  const seen = lately.get(ip);
  const mine = seen && seen.until > now ? seen : { n: 0, until: now + 60_000 };
  if (++mine.n > 10) return reply({ ok: true });
  if (lately.size > 1000) lately.clear();
  lately.set(ip, mine);
  try {
    const b = await readJson<Record<string, unknown>>(req, 8_000);
    console.error(`[screen] ${clip(b.what, 300)} | ${clip(b.page, 60)} | ${clip(b.build, 40)} | ${clip(b.where, 2000)}`);
    return reply({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
