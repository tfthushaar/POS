"use client";

import { useEffect, useState } from "react";
import { askAi, useAi, warmAi } from "@/lib/ai";
import { LIMITS, type ReadMenuRequest, type ReadMenuResult } from "@/lib/ai-types";
import { currencyExponent, money } from "@/lib/money";
import { parseMenuText } from "@/lib/menu-text";
import { plural } from "@/lib/orders";
import { useMe } from "@/lib/session";
import { usePos } from "@/lib/store";
import { COURSES } from "@/lib/types";
import { approve } from "./Approval";
import { Modal, Seg, toast, useFmt } from "./ui";

type Read = ReadMenuResult["categories"];

/** Paste a menu from a website, PDF or document, check what was read, then add it. */
export default function MenuImport({ onClose }: { onClose: () => void }) {
  const ai = useAi();
  const stations = usePos((s) => s.settings.stations);
  const coursing = usePos((s) => s.settings.coursing);
  const hasMenu = usePos((s) => s.items.length > 0);
  const me = useMe()!;
  const fmt = useFmt();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [read, setRead] = useState<Read | null>(null);
  const [plain, setPlain] = useState(false);
  useEffect(warmAi, []);

  async function readMenu() {
    const t = text.trim();
    if (!t) return;
    setError("");
    if (!ai) {
      show(parseMenuText(t, stations).categories);
      return;
    }
    setBusy(true);
    const body: ReadMenuRequest = { text: t.slice(0, LIMITS.menuText), stations };
    // Never a dead end: if the AI cannot be reached, the text is read line by line on this device.
    const r = await askAi<ReadMenuResult>("/api/ai/menu", body, 50_000).catch(() => ({ ...parseMenuText(t, stations), plain: true }));
    setBusy(false);
    setPlain(!!r.plain);
    show(r.categories);
  }

  function show(cats: Read) {
    if (!cats.length) {
      setError(ai ? "No items with prices were found in that text." : "No items were found. Put each item on its own line with its price at the end, and each category name on a line of its own.");
      return;
    }
    setRead(cats);
  }

  // Prices come back in the menu's own units (12.5); the till keeps whole minor units (1250).
  const minor = (price: number) => Math.max(0, Math.round(price * 10 ** currencyExponent(fmt.currency)));

  async function save(replace: boolean) {
    if (!read) return;
    if (replace) {
      const ok = await approve({ title: "Replace the whole menu?", detail: "Every category and item now on the menu is removed first. Past orders keep their details.", reasons: [], needManager: true, confirm: true, okLabel: "Replace", me });
      if (!ok) return;
    }
    usePos.getState().importMenu(
      read.map((c) => ({ ...c, items: c.items.map((i) => ({ ...i, price: minor(i.price) })) })),
      replace,
    );
    toast(`${plural(read.reduce((n, c) => n + c.items.length, 0), "item")} added to the menu`);
    onClose();
  }

  if (read) {
    const count = read.reduce((n, c) => n + c.items.length, 0);
    const set = (ci: number, patch: Partial<Read[number]>) => setRead(read.map((c, j) => (j === ci ? { ...c, ...patch } : c)));
    return (
      <Modal title="Check the menu" sub={`${plural(read.length, "category", "categories")}, ${plural(count, "item")}. Remove anything that is not right.`} onClose={onClose} wide>
        <div className="note">
          {plain && "Some of this was read without AI, so check names and prices. "}
          Allergens are only filled in where your menu text names them. Check every item in Setup, Menu before you serve it.
        </div>
        {read.map((c, ci) => (
          <div key={ci} className="col" style={{ gap: 6 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <input className="input" style={{ maxWidth: 240 }} value={c.name} onChange={(e) => set(ci, { name: e.target.value })} aria-label="Category name" />
              {stations.length > 1 && <Seg value={c.station} onChange={(station) => set(ci, { station })} options={stations.map((s) => ({ value: s, label: s }))} />}
              {coursing && (
                <select className="select" style={{ width: 150 }} value={c.course} onChange={(e) => set(ci, { course: Number(e.target.value) })} aria-label="Course">
                  {COURSES.map((name, i) => (
                    <option key={name} value={i}>{name}</option>
                  ))}
                </select>
              )}
              <button className="btn ghost sm" onClick={() => setRead(read.filter((_, j) => j !== ci))}>
                Remove
              </button>
            </div>
            <table className="data">
              <tbody>
                {c.items.map((i, ii) => (
                  <tr key={ii}>
                    <td>{i.name}</td>
                    <td className="mute small">{i.allergens.join(", ")}</td>
                    <td className="num right" style={{ width: 90 }}>{i.price > 0 ? money(minor(i.price), fmt) : <span className="mute">No price</span>}</td>
                    <td className="right" style={{ width: 80 }}>
                      <button className="btn ghost sm" onClick={() => set(ci, { items: c.items.filter((_, j) => j !== ii) })}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <div className="row wrap">
          <button className="btn lg" onClick={() => setRead(null)}>
            Back
          </button>
          {hasMenu && (
            <button className="btn lg" disabled={!count} onClick={() => void save(true)}>
              Replace the whole menu
            </button>
          )}
          <button className="btn primary lg grow" disabled={!count} onClick={() => void save(false)}>
            {hasMenu ? `Add ${plural(count, "item")} to the menu` : `Add ${plural(count, "item")}`}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Import a menu" sub="Copy your menu from your website, a PDF or a document, and paste it here." onClose={onClose}>
      <textarea className="textarea" autoFocus rows={10} maxLength={LIMITS.menuText} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Starters\nSoup of the day  6.50\nSalt and pepper squid  8.50\n\nMains\nFish and chips  16.50"} />
      {!ai && <span className="mute small">Each item on its own line with its price at the end. A line with no price starts a new category.</span>}
      {error && <div className="note">{error}</div>}
      <button className="btn primary lg" disabled={!text.trim() || busy} onClick={() => void readMenu()}>
        {busy ? "Reading the menu" : "Read the menu"}
      </button>
    </Modal>
  );
}
