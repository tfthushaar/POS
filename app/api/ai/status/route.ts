import { aiKey, reply } from "@/lib/ai-server";

export const dynamic = "force-dynamic";

/** Tells the till whether the AI helpers are switched on, so it can hide them when they are not. */
export function GET() {
  return reply({ enabled: !!aiKey() });
}
