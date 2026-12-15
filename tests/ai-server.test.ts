import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Each test loads the module fresh, because it remembers which models are resting.
async function setup(answer: (model: string, signal: AbortSignal) => Promise<Response>) {
  vi.resetModules();
  const asked: string[] = [];
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const model = JSON.parse(String(init.body)).model as string;
    asked.push(model);
    return answer(model, init.signal!);
  });
  const { chatJson } = await import("@/lib/ai-server");
  const ask = (over = {}) => chatJson<{ ok: string }>({ system: "", user: "", answerTokens: 10, timeoutMs: 400, hedgeMs: 60, check: (r) => ((r as { ok?: string }).ok ? r : null), ...over });
  return { ask, asked };
}
const good = (ok: string) => Response.json({ choices: [{ message: { content: JSON.stringify({ ok }) } }] });
const never = (signal: AbortSignal) => new Promise<Response>((_, no) => signal.addEventListener("abort", () => no(signal.reason)));

describe("AI calls keep working when a model does not", () => {
  beforeEach(() => void vi.stubEnv("GROQ_API_KEY", "test"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uses one model when it answers", async () => {
    const { ask, asked } = await setup(async (m) => good(m));
    expect((await ask()).ok).toBe("openai/gpt-oss-120b");
    expect(asked).toHaveLength(1);
  });
  it("moves on at once from a busy model, and leaves it alone after", async () => {
    const { ask, asked } = await setup(async (m) => (m.includes("120b") ? new Response("", { status: 429, headers: { "retry-after": "30" } }) : good(m)));
    expect((await ask()).ok).toContain("qwen");
    expect((await ask()).ok).toContain("qwen");
    expect(asked.filter((m) => m.includes("120b"))).toHaveLength(1);
  });
  it("races a slow model with the next", async () => {
    const { ask } = await setup((m, signal) => (m.includes("120b") ? never(signal) : Promise.resolve(good(m))));
    const t = Date.now();
    expect((await ask()).ok).toContain("qwen");
    expect(Date.now() - t).toBeLessThan(300);
  });
  it("moves on from an answer that makes no sense", async () => {
    const { ask } = await setup(async (m) => (m.includes("20b") && !m.includes("120b") ? good("yes") : Response.json({ choices: [{ message: { content: "{}" } }] })));
    expect((await ask()).ok).toBe("yes");
  });
  it("fails once when every model has failed, and never hangs", async () => {
    const down = await setup(async () => new Response("", { status: 500 }));
    await expect(down.ask()).rejects.toThrow("could not read");
    expect(down.asked).toHaveLength(3);
    const silent = await setup((_, signal) => never(signal));
    await expect(silent.ask()).rejects.toBeTruthy();
  });
});
