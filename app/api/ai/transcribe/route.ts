import { AiError, clip, failure, refuse, reply, transcribe } from "@/lib/ai-server";
import { LIMITS } from "@/lib/ai-types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TYPES: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-m4a": "m4a" };

/** Turns a spoken order into text. The till then reads that text like a typed order. */
export async function POST(req: Request) {
  const refused = refuse(req);
  if (refused) return refused;
  try {
    if (Number(req.headers.get("content-length") ?? 0) > LIMITS.audioBytes + 64_000) throw new AiError(413, "That recording is too long.");
    const form = await req.formData();
    const audio = form.get("audio");
    if (!(audio instanceof Blob) || audio.size === 0) throw new AiError(400, "No recording came through.");
    if (audio.size > LIMITS.audioBytes) throw new AiError(413, "That recording is too long.");
    const kind = audio.type.split(";")[0];
    const ext = TYPES[kind];
    if (!ext) throw new AiError(415, "This browser records in a format that cannot be read.");
    const prompt = clip(form.get("prompt"), 600);
    const language = /^[a-z]{2}$/.test(String(form.get("language") ?? "")) ? String(form.get("language")) : "";
    const text = await transcribe(audio, `order.${ext}`, prompt, language);
    return reply({ text: text.slice(0, LIMITS.orderText) });
  } catch (e) {
    return failure(e);
  }
}
