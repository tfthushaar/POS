"use client";

import { useEffect } from "react";
import { getData, start, useLink } from "@/lib/engine";

/** Opens the menu as someone sitting at a free table in the demo restaurant would see it. */
export default function CustomerDemo() {
  const stage = useLink((s) => s.stage);
  const venue = useLink((s) => s.venue);
  useEffect(start, []);
  useEffect(() => {
    if (stage === "loading") return;
    const { tables, orders, settings } = getData();
    if (stage !== "ready" || !settings.demo) return location.replace("/order");
    const free = tables.filter((t) => !orders.some((o) => o.status === "open" && o.tableId === t.id));
    const table = free.find((t) => t.name === "5") ?? free[0] ?? tables[0];
    location.replace(`/g/${venue ?? "here"}${table ? `/${table.id}` : ""}`);
  }, [stage, venue]);
  return null;
}
