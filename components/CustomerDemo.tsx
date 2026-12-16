"use client";

import { useEffect } from "react";
import { getData, start, useLink } from "@/lib/engine";
import { customerTable } from "@/lib/guest-here";

/** Opens the menu as someone sitting at a free table in the demo restaurant would see it. */
export default function CustomerDemo() {
  const stage = useLink((s) => s.stage);
  const venue = useLink((s) => s.venue);
  useEffect(start, []);
  useEffect(() => {
    if (stage === "loading") return;
    if (stage !== "ready" || !getData().settings.demo) return location.replace("/order");
    const table = customerTable();
    location.replace(`/g/${venue ?? "here"}${table ? `/${table}` : ""}`);
  }, [stage, venue]);
  return null;
}
