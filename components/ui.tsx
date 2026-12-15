"use client";

import { money, type MoneyFmt } from "@/lib/money";
import { usePos } from "@/lib/store";

export * from "./base";

export function useFmt(): MoneyFmt {
  const currency = usePos((s) => s.settings.currency);
  const locale = usePos((s) => s.settings.locale);
  return { currency, locale };
}

export function useMoney(): (minor: number) => string {
  const fmt = useFmt();
  return (minor: number) => money(minor, fmt);
}
