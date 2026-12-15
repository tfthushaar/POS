// Server only: talks to Groq with the key from the environment. Never import this from a client component.

const GROQ = "https://api.groq.com/openai/v1";

export function aiKey(): string | null {
  return process.env.GROQ_API_KEY?.trim() || null;
}

function model(): string {
  return process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b";
}

export class AiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/* ---------- guards ---------- */

const hits = new Map<string, number[]>();
const WINDOW = 60_000;
const PER_WINDOW = 20;

/**
 * Every AI route passes through here first: AI switched on, called from this site's own pages,
 * and no more than 20 calls a minute from one address. Returns a response to send back when refused.
 */
export function refuse(req: Request): Response | null {
  if (!aiKey()) return reply({ error: "AI is not switched on." }, 503);

  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let sameSite = false;
  try {
    sameSite = !!origin && !!host && new URL(origin).host === host;
  } catch {
    sameSite = false;
  }
  if (!sameSite) return reply({ error: "Not allowed." }, 403);

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= PER_WINDOW) return reply({ error: "Too many requests. Try again in a minute." }, 429);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear(); // memory stays bounded on a long-lived server
  return null;
}

/** Reads a JSON body no larger than `max` characters. */
export async function readJson<T>(req: Request, max: number): Promise<T> {
  const text = await req.text();
  if (text.length > max) throw new AiError(413, "That is too long to read in one go.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AiError(400, "Bad request.");
  }
}

export function failure(e: unknown): Response {
  if (e instanceof AiError) return reply({ error: e.message }, e.status);
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
    return reply({ error: "The AI took too long. Try again." }, 504);
  }
  return reply({ error: "Something went wrong reading that. Try again." }, 502);
}

async function groqError(res: Response): Promise<AiError> {
  if (res.status === 429) return new AiError(429, "The AI is busy. Try again in a minute.");
  if (res.status === 401 || res.status === 403) return new AiError(503, "The AI key was not accepted.");
  return new AiError(502, "The AI could not read that. Try again.");
}

/* ---------- calls ---------- */

/** One chat call whose answer must match `schema` exactly (Groq structured outputs, strict mode). */
export async function chatJson<T>(opts: { system: string; user: string; name: string; schema: object; maxTokens: number; timeoutMs: number }): Promise<T> {
  const started = Date.now();
  const call = (strict: boolean) =>
    fetch(`${GROQ}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${aiKey()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: model(),
        messages: [
          { role: "system", content: opts.system },
          { role: "user", content: opts.user },
        ],
        response_format: { type: "json_schema", json_schema: { name: opts.name, strict, schema: opts.schema } },
        reasoning_effort: "low",
        temperature: 0,
        max_completion_tokens: opts.maxTokens,
      }),
      signal: AbortSignal.timeout(Math.max(5_000, opts.timeoutMs - (Date.now() - started))),
    });
  let res = await call(true);
  // A schema the strict decoder will not take (a very long menu, say) is tried once more in best-effort
  // mode. The routes check every answer themselves either way.
  if (res.status === 400) res = await call(false);
  if (!res.ok) throw await groqError(res);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new AiError(502, "The AI gave no answer. Try again.");
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new AiError(502, "The AI answer was cut short. Try a shorter text.");
  }
}

/** Speech to text. `prompt` carries menu words so dish names are spelled the way the menu spells them. */
export async function transcribe(audio: Blob, filename: string, prompt: string, language: string): Promise<string> {
  const form = new FormData();
  form.append("file", audio, filename);
  form.append("model", "whisper-large-v3-turbo");
  form.append("response_format", "json");
  form.append("temperature", "0");
  if (prompt) form.append("prompt", prompt);
  if (language) form.append("language", language);
  const res = await fetch(`${GROQ}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${aiKey()}` },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw await groqError(res);
  const data = (await res.json()) as { text?: string };
  return (data.text ?? "").trim();
}

/* ---------- small cleaners for what comes back ---------- */

export function clip(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function whole(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === "number" ? Math.round(v) : NaN;
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}
