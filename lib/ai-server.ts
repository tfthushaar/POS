// Server only: talks to Groq with the key from the environment. Never import this from a client component.

const GROQ = "https://api.groq.com/openai/v1";

export function aiKey(): string | null {
  return process.env.GROQ_API_KEY?.trim() || null;
}

interface Model {
  id: string;
  effort: "none" | "low" | "medium";
  /** The longest answer this model may be asked for. It refuses a job that asks for more. */
  room?: number;
}

/**
 * Tried in this order. Each model has its own rate limit, so one being busy does not stop the next. The
 * efforts are the lowest at which each one splits "3 burgers, one without cheese" correctly every time.
 */
const MODELS: Model[] = [
  { id: "openai/gpt-oss-120b", effort: "low" },
  { id: "qwen/qwen3.8-27b", effort: "none", room: 800 },
  { id: "openai/gpt-oss-20b", effort: "medium" },
];

function models(answerTokens: number): Model[] {
  const first = process.env.GROQ_MODEL?.trim();
  const all = MODELS.filter((m) => (m.room ?? Infinity) >= answerTokens && m.id !== first);
  return first ? [MODELS.find((m) => m.id === first) ?? { id: first, effort: "low" }, ...all] : all;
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

/** Called from this site's own pages, not from somewhere else. */
export function sameSite(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return !!origin && !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function ipOf(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
}

/**
 * Every AI route passes through here first: AI switched on, called from this site's own pages,
 * and no more than 20 calls a minute from one address. Returns a response to send back when refused.
 */
export function refuse(req: Request): Response | null {
  if (!aiKey()) return reply({ error: "AI is not switched on." }, 503);
  if (!sameSite(req)) return reply({ error: "Not allowed." }, 403);

  const ip = ipOf(req);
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
  return parseJson<T>(text);
}

export function parseJson<T>(text: string): T {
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
  console.error(e);
  return reply({ error: "Something went wrong. Try again." }, 502);
}

/* ---------- calls ---------- */

/** Models to leave alone until a time: one that said it is over its limit is not asked again before then. */
const resting = new Map<string, number>();

function groqError(res: Response, model: string): AiError {
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    resting.set(model, Date.now() + (Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600) : 20) * 1000);
    return new AiError(429, "The AI is busy. Try again in a minute.");
  }
  if (res.status === 401 || res.status === 403) return new AiError(503, "The AI key was not accepted.");
  return new AiError(502, "The AI could not read that. Try again.");
}

async function askModel<T>(model: Model, opts: ChatOptions, signal: AbortSignal): Promise<T> {
  const res = await fetch(`${GROQ}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${aiKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: model.id,
      // The system text (rules and menu) comes first and never changes between orders, so Groq can reuse
      // its work on it from one call to the next.
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
      response_format: { type: "json_object" },
      reasoning_effort: model.effort,
      temperature: 0,
      // Thinking counts towards the limit too, so a model that thinks first needs space for both.
      max_completion_tokens: opts.answerTokens + (model.effort === "none" ? 0 : 2_000),
    }),
    signal,
  });
  if (!res.ok) throw groqError(res, model.id);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.choices?.[0]?.message?.content ?? "");
  } catch {
    throw new AiError(502, "The AI gave no clear answer. Try again.");
  }
  const good = opts.check(parsed);
  if (good == null) throw new AiError(502, "The AI gave no clear answer. Try again.");
  return good as T;
}

export interface ChatOptions {
  system: string;
  user: string;
  /** Space for the answer itself. */
  answerTokens: number;
  /** Give up after this long. The till then reads the text itself. */
  timeoutMs: number;
  /** Start the next model as well when there is no answer after this long. */
  hedgeMs: number;
  /** Which model goes first, so pieces of one big job can be spread out. */
  startAt?: number;
  /** Turns the raw answer into a trusted one, or null when it makes no sense. */
  check: (raw: unknown) => unknown;
}

/**
 * One question, first good answer wins. A model that fails hands over to the next at once; one that is
 * slow is raced by the next. Only when every model has failed does this throw.
 */
export async function chatJson<T>(opts: ChatOptions): Promise<T> {
  const all = models(opts.answerTokens);
  const turn = (opts.startAt ?? 0) % all.length;
  const ordered = [...all.slice(turn), ...all.slice(0, turn)];
  const awake = ordered.filter((m) => (resting.get(m.id) ?? 0) <= Date.now());
  const queue = awake.length ? awake : ordered;
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(opts.timeoutMs)]);

  return new Promise<T>((resolve, reject) => {
    let running = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (run: () => void) => {
      done = true;
      clearTimeout(timer);
      stop.abort();
      run();
    };
    const next = () => {
      const model = queue.shift();
      if (!model || done) return;
      clearTimeout(timer);
      running++;
      timer = setTimeout(next, opts.hedgeMs);
      askModel<T>(model, opts, signal).then(
        (answer) => {
          if (!done) finish(() => resolve(answer));
        },
        (e) => {
          running--;
          if (done) return;
          if (signal.aborted || (!running && !queue.length)) finish(() => reject(e));
          else next();
        },
      );
    };
    next();
  });
}

/** Speech to text. `prompt` carries menu words so dish names are spelled the way the menu spells them. */
export async function transcribe(audio: Blob, filename: string, prompt: string, language: string): Promise<string> {
  let last: unknown;
  for (const model of ["whisper-large-v3-turbo", "whisper-large-v3"]) {
    if ((resting.get(model) ?? 0) > Date.now()) continue;
    try {
      const form = new FormData();
      form.append("file", audio, filename);
      form.append("model", model);
      form.append("response_format", "json");
      form.append("temperature", "0");
      if (prompt) form.append("prompt", prompt);
      if (language) form.append("language", language);
      const res = await fetch(`${GROQ}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${aiKey()}` },
        body: form,
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw groqError(res, model);
      return (((await res.json()) as { text?: string }).text ?? "").trim();
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new AiError(429, "The AI is busy. Type the order instead.");
}

/** Opens the connection to Groq ahead of time, so the first real question does not wait for it. */
export async function warm(): Promise<void> {
  if (!aiKey()) return;
  await fetch(`${GROQ}/models`, { headers: { Authorization: `Bearer ${aiKey()}` }, signal: AbortSignal.timeout(3000) })
    .then((r) => r.arrayBuffer())
    .catch(() => {});
}

/* ---------- small cleaners for what comes back ---------- */

export function clip(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function whole(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === "number" ? Math.round(v) : NaN;
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}

export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
