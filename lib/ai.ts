"use client";

import { useEffect, useState } from "react";

// Browser side of the AI helpers. They are only shown when the server says AI is switched on.

let status: Promise<boolean> | null = null;

function aiStatus(): Promise<boolean> {
  status ??= fetch("/api/ai/status", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { enabled: false }))
    .then((d: { enabled?: boolean }) => !!d.enabled)
    .catch(() => {
      status = null; // offline now; ask again next time
      return false;
    });
  return status;
}

/** True once the server confirms AI is on; false while asking, offline, or switched off. */
export function useAi(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void aiStatus().then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, []);
  return on;
}

async function answer<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

function offline(): never {
  throw new Error("No internet connection. This needs to be online.");
}

export async function askAi<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(offline);
  return answer<T>(res);
}

export async function askTranscribe(audio: Blob, prompt: string, language: string): Promise<string> {
  const form = new FormData();
  form.append("audio", audio);
  form.append("prompt", prompt);
  form.append("language", language);
  const res = await fetch("/api/ai/transcribe", { method: "POST", body: form }).catch(offline);
  return (await answer<{ text: string }>(res)).text;
}
