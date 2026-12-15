"use client";

import { useMemo } from "react";
import { usePos } from "@/lib/store";
import type { Item } from "@/lib/types";
import OptionSheet from "./OptionSheet";
import { useMoney } from "./ui";

/** The options of an item on the till's own menu. */
export default function ItemOptions(props: {
  item: Item;
  initial?: { optionIds: string[]; qty: number; note: string };
  editing?: boolean;
  onSave: (r: { optionIds: string[]; qty: number; note: string }) => void;
  onClose: () => void;
}) {
  const { item, ...rest } = props;
  const all = usePos((s) => s.modifierGroups);
  const groups = useMemo(() => all.filter((g) => item.modifierGroupIds.includes(g.id)), [all, item.modifierGroupIds]);
  const money = useMoney();
  return <OptionSheet name={item.name} price={item.price} groups={groups} money={money} {...rest} />;
}
