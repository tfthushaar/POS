import { aiKey, reply, sameSite, warm } from "@/lib/ai-server";

export const dynamic = "force-dynamic";

/**
 * Tells the till whether the AI helpers are switched on. Asked with ?warm when someone opens a screen that
 * uses them, so the connection is already open by the time they have finished typing.
 */
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.has("warm") && (sameSite(req) || req.headers.get("sec-fetch-site") === "same-origin")) await warm();
  return reply({ enabled: !!aiKey() });
}
