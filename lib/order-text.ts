import type { OrderMenuItem, ReadOrderRequest, ReadOrderResult } from "./ai-types";

// Reads an order on the device, with no AI. `sure` is true only when every word was understood, so a
// simple order ("2 fish and chips, a cola, table 4") is read at once and anything unclear goes to the AI.
// The same reading is the fallback when the AI cannot be reached.

const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2, dozen: 12,
};
const NUM = `(\\d{1,2}|${Object.keys(NUMBERS).filter((w) => w.length > 2).join("|")})`;

/** Words that carry no order of their own. */
const FILLER = new Set(
  "please pls plz thanks thank you cheers hi hello hey can could may i we ill id i'd i'll we'd we'll would like want get have take order the some of with and also plus then for me us portion portions it".split(" "),
);
/** Small words inside dish names that people add or leave out. */
const JOINING = new Set(["and", "of", "the", "with", "in", "on", "a"]);

/** "Burgers" and "burger" are the same word to a till. */
function stem(w: string): string {
  if (w === "n" || w === "&") return "and";
  if (w.length > 4 && /(ches|shes|sses|xes|toes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  return w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
}

function words(s: string): string[] {
  return (s.toLowerCase().replace(/[’`]/g, "'").match(/&|[\p{L}\p{N}']+/gu) ?? []).map(stem);
}

const toNumber = (w: string): number => (/^\d+$/.test(w) ? Number(w) : (NUMBERS[w] ?? 0));

/** Today's clock time nearest after `now`: "7:30" said at 18:40 is 19:30. */
function nextTime(h: number, m: number, half: string | undefined, now: string): string {
  if (h > 23 || m > 59) return "";
  const text = (hh: number) => `${String(hh).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  if (half) return text((h % 12) + (half.startsWith("p") ? 12 : 0));
  if (h > 12 || h === 0) return text(h);
  const options = [text(h % 12), text((h % 12) + 12)];
  return options.find((t) => t >= now) ?? options[1];
}

function plus(now: string, minutes: number): string {
  const [h, m] = now.split(":").map(Number);
  const t = (h * 60 + m + minutes) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

interface Dish {
  item: OrderMenuItem;
  all: string;
  key: Set<string>;
}

export function readOrderText(req: ReadOrderRequest): { result: ReadOrderResult; sure: boolean } {
  const result: ReadOrderResult = {
    lines: [], unmatched: [], orderType: "unknown", table: "", guests: 0, customerName: "", phone: "", address: "", readyAt: "", allergy: "", note: "",
  };
  const dishes: Dish[] = req.menu.map((item) => {
    const w = words(item.name);
    return { item, all: w.join(" "), key: new Set(w.filter((x) => !JOINING.has(x))) };
  });
  const isDishWord = (w: string) => dishes.some((d) => d.key.has(stem(w.toLowerCase())));
  let sure = true;
  let text = ` ${req.text.replace(/[’`]/g, "'")} `;

  /** Takes the first match out of the text and hands it to `use`. `use` returns false to leave it in. */
  const take = (re: RegExp, use: (m: RegExpExecArray) => boolean | void) => {
    const m = re.exec(text);
    if (m && use(m) !== false) text = `${text.slice(0, m.index)} ; ${text.slice(m.index + m[0].length)}`;
  };

  /* ---------- who, where and when ---------- */

  take(/(?:\b(?:phone|tel|mobile|number|on)\s*:?\s*)?\+?\d[\d\s().-]{7,}\d/i, (m) => {
    const digits = m[0].replace(/[^\d+ ]/g, "").trim();
    if (digits.replace(/\D/g, "").length < 9) return false;
    result.phone = digits;
  });
  take(/\b(?:(?:for|on|at|to)\s+)?table\s+(?:number\s+)?([\p{L}\p{N}]+)/iu, (m) => {
    const said = NUMBERS[m[1].toLowerCase()] && m[1].length > 2 ? String(NUMBERS[m[1].toLowerCase()]) : m[1];
    const name = req.tables.find((t) => t.toLowerCase() === said.toLowerCase());
    result.table = name ?? said;
    result.orderType = "dine-in";
  });
  take(new RegExp(`\\b(?:(?:party|table|group) of ${NUM}|(?:for )?${NUM} (?:people|guests?|covers|adults)|there(?:'s|s| are| is)? ${NUM} of us)\\b`, "i"), (m) => {
    result.guests = toNumber((m[1] ?? m[2] ?? m[3]).toLowerCase());
  });
  take(new RegExp(`\\b(?:(?:at|for|by|around|about|ready)\\s+)*(?:half(?: past)? ${NUM}|quarter (to|past) ${NUM})\\s*(am|pm)?\\b`, "i"), (m) => {
    const to = m[2]?.toLowerCase() === "to";
    const h = toNumber((m[1] ?? m[3]).toLowerCase());
    if (h < 1 || h > 12) return false;
    result.readyAt = m[1] ? nextTime(h, 30, m[4]?.toLowerCase(), req.now) : nextTime(to ? (h === 1 ? 12 : h - 1) : h, to ? 45 : 15, m[4]?.toLowerCase(), req.now);
  });
  if (!result.readyAt) {
    take(/\b(?:(?:at|for|by|around|about|ready)\s+)*(\d{1,2})(?:[:.](\d{2})\s*(am|pm)?|\s*(am|pm))\b/i, (m) => {
      const t = nextTime(Number(m[1]), Number(m[2] ?? 0), (m[3] ?? m[4])?.toLowerCase(), req.now);
      if (!t) return false;
      result.readyAt = t;
    });
  }
  if (!result.readyAt && req.now) {
    take(new RegExp(`\\bin (?:(half an hour)|(an hour)|(?:about )?(\\d{1,3}) ?min(?:ute)?s?)\\b`, "i"), (m) => {
      result.readyAt = plus(req.now, m[1] ? 30 : m[2] ? 60 : Number(m[3]));
    });
  }
  take(/\b(?:for\s+)?(?:take\s?-?away|collection|collecting|to collect|pick(?:ing)?\s?-?up|to go)\b/i, () => void (result.orderType = "takeaway"));
  take(/\b(?:to\s+)?(?:eat(?:ing)?|dine|dining)[\s-]in\b/i, () => void (result.orderType = "dine-in"));
  take(/\b(?:for\s+)?deliver(?:y|ed)?\b/i, () => {
    // The address is free text, which only the AI can tell from the rest.
    result.orderType = "delivery";
    sure = false;
  });

  take(/\b(?:(?:i'm|i am|is|are|one is)\s+)?(?:allergic to|allergy to|allergy:|allergies:)\s*([\p{L} ]+?)(?=[.,;\n]|\s*$)/iu, (m) => void (result.allergy = m[1].trim()));
  if (!result.allergy) take(/\b((?:[\p{L}]+ and )?[\p{L}]+)\s+allerg(?:y|ies)\b/iu, (m) => void (result.allergy = m[1].replace(/^(?:a|an|has|with|and)\s+/i, "").trim()));
  if (!result.allergy) take(/\b(?:(?:i'm|i am|is)\s+)?(?:a\s+)?(coeliac|celiac)\b/i, () => void (result.allergy = "Coeliac"));
  // Anything else about allergies or diet must never be passed over.
  if (/allerg|intoleran|coeliac|celiac|\bvegan\b|\bveggie\b|vegetarian|halal|kosher|[-\s]free\b/i.test(text)) sure = false;

  take(/\b(?:for|under|name'?s?(?: is)?:?)\s+(\p{Lu}[\p{L}'-]+)\b/u, (m) => {
    if (isDishWord(m[1]) || NUMBERS[m[1].toLowerCase()]) return false;
    result.customerName = m[1];
  });

  /* ---------- dishes ---------- */

  text = text.replace(/\b(?:a )?couple(?: of)?\b/gi, "2").replace(/\bhalf a dozen\b/gi, "6").replace(/\ba dozen\b/gi, "12");
  const tokens: { w: string; raw: string; stop: boolean }[] = (text.match(/[;,.\n!?]|&|[\p{L}\p{N}']+/gu) ?? []).map((raw) => ({
    w: stem(raw.toLowerCase()),
    raw,
    stop: /^[;,.\n!?]$/.test(raw),
  }));

  const left: string[][] = [];
  let run: string[] = [];
  const leave = (raw: string) => void run.push(raw);
  const endRun = () => {
    if (run.length) left.push(run);
    run = [];
  };

  /** The longest phrase from `i` that names exactly one dish, with how many words it used. */
  function dishAt(i: number): { item: OrderMenuItem; used: number } | null {
    const phrase: string[] = [];
    for (let j = i; j < tokens.length && !tokens[j].stop && phrase.length < 9; j++) phrase.push(tokens[j].w);
    for (let n = phrase.length; n > 0; n--) {
      const part = phrase.slice(0, n);
      const said = part.join(" ");
      const exact = dishes.filter((d) => d.all === said);
      if (exact.length === 1) return { item: exact[0].item, used: n };
      const key = part.filter((w) => !JOINING.has(w));
      if (!key.length || JOINING.has(part[0]) || JOINING.has(part[n - 1]) || !key.some((w) => w.length > 2 && !/^\d/.test(w))) continue;
      // Said twice means two dishes: "fish and chips and chips" is not one plate.
      if (new Set(key).size < key.length) continue;
      const near = dishes.filter((d) => key.every((w) => d.key.has(w)));
      if (near.length === 1) return { item: near[0].item, used: n };
    }
    return null;
  }

  /** An option of `item` named from `i`, longest first, so "medium rare" beats "medium". */
  function optionAt(item: OrderMenuItem, i: number): { id: string; max: number; group: string; used: number } | null {
    let best: { id: string; max: number; group: string; used: number } | null = null;
    for (const g of item.groups)
      for (const o of g.options) {
        const w = words(o.name);
        const last = w[w.length - 1];
        const short = w.length > 1 && /^(milk|sauce)$/.test(last) ? w.slice(0, -1) : w;
        for (const name of [w, short]) {
          if (name.every((x, k) => tokens[i + k]?.w === x && !tokens[i + k].stop) && name.length > (best?.used ?? 0)) best = { id: o.id, max: g.max, group: g.name, used: name.length };
        }
      }
    return best;
  }

  let line: ReadOrderResult["lines"][number] | null = null;
  let lineItem: OrderMenuItem | null = null;
  let qty = null as { n: number; raw: string } | null;
  const dropQty = () => {
    // A number with no dish after it ("one well done") means something this reader cannot follow.
    if (qty) {
      leave(qty.raw);
      sure = false;
    }
    qty = null;
  };

  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i];
    if (t.stop) {
      dropQty();
      endRun();
      i++;
      continue;
    }
    const after = /^x(\d{1,2})$/.exec(t.w) ?? (t.w === "x" && /^\d{1,2}$/.test(tokens[i + 1]?.w ?? "") && line && !qty ? [t.w, tokens[i + 1].w] : null);
    if (after && line && !qty) {
      line.qty = Math.max(1, Number(after[1]));
      i += t.w === "x" ? 2 : 1;
      continue;
    }
    if (/^(no|without|minus)$/.test(t.w) && line && !qty) {
      const wish: string[] = [];
      let j = i + 1;
      while (j < tokens.length && !tokens[j].stop && tokens[j].w !== "and" && wish.length < 3 && !toNumber(tokens[j].w) && !FILLER.has(tokens[j].w)) wish.push(tokens[j++].raw.toLowerCase());
      if (wish.length) {
        line.note = [line.note, `no ${wish.join(" ")}`].filter(Boolean).join(", ");
        i = j;
        continue;
      }
    }
    const dish = dishAt(i);
    const opt = line && lineItem && !qty ? optionAt(lineItem, i) : null;
    if (opt && line && opt.used >= (dish?.used ?? 0)) {
      const taken = lineItem!.groups.find((g) => g.name === opt.group)!.options.filter((o) => line!.optionIds.includes(o.id)).length;
      if (!line.optionIds.includes(opt.id)) {
        if (taken < Math.max(1, opt.max)) line.optionIds.push(opt.id);
        else sure = false; // two answers to one choice
      }
      i += opt.used;
      continue;
    }
    if (dish) {
      const count = (qty as { n: number } | null)?.n ?? 1;
      line = { itemId: dish.item.id, qty: Math.max(1, count), optionIds: [], note: "" };
      lineItem = dish.item;
      result.lines.push(line);
      qty = null;
      endRun();
      i += dish.used;
      continue;
    }
    const num = /^(\d{1,2})x?$/.exec(t.w);
    if (num || NUMBERS[t.w]) {
      if (qty && !(qty.raw === "a" || qty.raw === "an")) dropQty();
      qty = { n: num ? Number(num[1]) : NUMBERS[t.w], raw: t.raw.toLowerCase() };
      i++;
      if (tokens[i]?.w === "x") i++;
      continue;
    }
    if (!FILLER.has(t.raw.toLowerCase()) && t.w !== "and") {
      dropQty();
      leave(t.raw);
      sure = false;
    }
    i++;
  }
  dropQty();
  endRun();

  result.unmatched = left.map((r) => r.join(" ")).slice(0, 20);
  if (!result.lines.length) sure = false;
  return { result, sure };
}
