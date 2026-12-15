"use client";

import type { NewLine } from "@/lib/store";
import type { Customer, OrderType } from "@/lib/types";

export interface QuickMeta {
  type?: OrderType;
  tableId?: string | null;
  guests?: number;
  customer?: Customer;
}

/** Natural-language order entry. Filled in with the AI milestone. */
export default function QuickOrder(_props: { onLines: (lines: NewLine[], meta: QuickMeta | null) => void }) {
  return null;
}
