"use client";

import { useEffect, useState } from "react";
import type { ReadOrderRequest, ReadOrderResult, SpokenOrderResult } from "./ai-types";
import { readOrderText } from "./order-text";
import { within } from "./signal";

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

/** Called when a screen that uses AI opens, so the connection is ready before the first question. */
export function warmAi() {
  void aiStatus().then((on) => {
    if (on) void fetch("/api/ai/status?warm", { cache: "no-store" }).catch(() => {});
  });
}

async function post<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const res = await fetch(path, { method: "POST", signal: within(timeoutMs), ...init }).catch((e: unknown) => {
    throw new Error(e instanceof Error && e.name === "TimeoutError" ? "That took too long." : "No internet connection.");
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

export function askAi<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
  return post<T>(path, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, timeoutMs);
}

/** Reads an order: at once on this device when every word is understood, otherwise with AI. */
export async function readOrder(body: ReadOrderRequest, ai: boolean): Promise<{ order: ReadOrderResult; plain: boolean }> {
  const here = readOrderText(body);
  if (here.sure) return { order: here.result, plain: false };
  if (ai) {
    try {
      return { order: await askAi<ReadOrderResult>("/api/ai/order", body, 10_000), plain: false };
    } catch {
      // The AI could not be reached. What this device read is still worth checking by eye.
    }
  }
  return { order: here.result, plain: true };
}

/** Sends a recording. Only the hearing needs the AI: the words heard are then read like a typed order. */
export async function hearOrder(audio: Blob, body: ReadOrderRequest, language: string): Promise<SpokenOrderResult> {
  const form = new FormData();
  form.append("audio", audio);
  form.append("order", JSON.stringify(body));
  form.append("language", language);
  return post<SpokenOrderResult>("/api/ai/order", { body: form }, 25_000);
}
