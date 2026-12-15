import { aiKey, reply } from "@/lib/ai-server";
import { DEMO } from "@/lib/mode";
import { db, hasDb } from "@/lib/server/db";

export const dynamic = "force-dynamic";

/** Open this after putting the till online: it says in one line each what is switched on. Also for uptime checks. */
export async function GET() {
  let devices = "off: no database is connected";
  let ok = true;
  if (hasDb()) {
    try {
      await (await db()).execute("SELECT 1");
      devices = "on";
    } catch (e) {
      console.error(e);
      devices = "broken: the database does not answer";
      ok = false;
    }
  }
  return reply({ ok, linkingAndGuestOrdering: devices, ai: aiKey() ? "on" : "off: no key", mode: DEMO ? "demo" : "real restaurant" }, ok ? 200 : 503);
}
