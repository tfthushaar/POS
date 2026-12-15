"use client";

import { useEffect, useState } from "react";
import { useDevice } from "@/lib/device";
import { useLink, venueInfo } from "@/lib/engine";
import { usePos } from "@/lib/store";
import { printNode } from "./Print";
import { QrCode } from "./QrCode";
import { Check, Field, Modal, Seg, toast } from "./ui";
import type { Tab } from "./Setup";

/** Turning on ordering from guests' phones, and printing the codes they scan. */
export default function GuestSetup({ go }: { go: (tab: Tab) => void }) {
  const s = usePos((x) => x.settings);
  const tables = usePos((x) => x.tables);
  const set = usePos((x) => x.updateSettings);
  const venue = useLink((x) => x.venue);
  const sound = useDevice((x) => x.guestSound);
  const setSound = useDevice((x) => x.setGuestSound);
  const [canLink, setCanLink] = useState(false);
  const [poster, setPoster] = useState(false);
  const [minutes, setMinutes] = useState(String(s.collectionMin));
  useEffect(() => setMinutes(String(s.collectionMin)), [s.collectionMin]);
  useEffect(() => void venueInfo().then((v) => setCanLink(!!v?.available)), []);

  const on = s.guestTables || s.guestCollection;
  const address = (table?: string) => `${location.origin}/g/${venue ?? "here"}${table ? `/${table}` : ""}`;

  return (
    <>
      <div className="group">
        <div className="col" style={{ gap: 2 }}>
          <h2 className="h2">Guests order from their own phone</h2>
          <span className="mute small">They scan a code, choose, and send. It lands on your till at once. There is nothing for them to install, and they pay as they do now.</span>
        </div>
        <Check on={s.guestTables} onChange={(v) => set({ guestTables: v })}>
          At the table
        </Check>
        <Check on={s.guestCollection} onChange={(v) => set({ guestCollection: v })}>
          For collection
        </Check>
      </div>

      {on && (
        <>
          <div className="group">
            <h2 className="h2">When an order arrives</h2>
            <Seg<string>
              value={s.guestAuto ? "auto" : "check"}
              onChange={(v) => set({ guestAuto: v === "auto" })}
              options={[
                { value: "check", label: "Staff check it first" },
                { value: "auto", label: "Straight to the kitchen" },
              ]}
            />
            <span className="mute small">An order with an allergy always waits for staff.</span>
            <Check on={sound} onChange={setSound}>
              Play a sound on this device
            </Check>
            {s.guestCollection && (
              <Field label="Collection is usually ready in (minutes)">
                <input
                  className="input num"
                  style={{ width: 120 }}
                  inputMode="numeric"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))}
                  onBlur={() => {
                    const n = Math.min(240, Math.max(1, Number(minutes) || s.collectionMin));
                    setMinutes(String(n));
                    if (n !== s.collectionMin) set({ collectionMin: n });
                  }}
                />
              </Field>
            )}
          </div>

          <div className="group">
            <h2 className="h2">See it as a guest</h2>
            <div className="row wrap">
              {s.guestTables && tables[0] && (
                <a className="btn" href={address(tables[0].id)} target="_blank" rel="noreferrer">
                  Table {tables[0].name}
                </a>
              )}
              {s.guestCollection && (
                <a className="btn" href={address()} target="_blank" rel="noreferrer">
                  Collection
                </a>
              )}
            </div>
            <span className="mute small">Opens in a new window. Send an order and watch it arrive here.</span>
          </div>

          <div className="group">
            <h2 className="h2">Codes to scan</h2>
            {venue ? (
              <>
                <div className="row wrap">
                  {s.guestTables && tables.length > 0 && (
                    <button className="btn primary" onClick={() => printNode(<TableCodes address={address} />, "page")}>
                      Print a code for every table
                    </button>
                  )}
                  {s.guestCollection && (
                    <button className="btn" onClick={() => setPoster(true)}>
                      Collection code and link
                    </button>
                  )}
                </div>
                <span className="mute small">Each code belongs to one table. Renaming a table keeps its code working.</span>
              </>
            ) : canLink ? (
              <>
                <span className="mute small">Guests&apos; phones reach your till through the internet, so the restaurant has to be saved online first. It takes one tap.</span>
                <div>
                  <button className="btn primary" onClick={() => go("devices")}>
                    Link this till
                  </button>
                </div>
              </>
            ) : (
              <span className="mute small">Codes for guests&apos; phones need the online service, which is not switched on for this server yet. Seeing it as a guest above works without it.</span>
            )}
          </div>
        </>
      )}

      {poster && (
        <Modal title="Collection" sub="For your window, website, or social pages" onClose={() => setPoster(false)}>
          <QrCode text={address()} size={208} label="Code for collection orders" />
          <div className="num small" style={{ textAlign: "center", overflowWrap: "anywhere" }}>
            {address()}
          </div>
          <div className="row">
            <button
              className="btn lg grow"
              onClick={() =>
                navigator.clipboard.writeText(address()).then(
                  () => toast("Link copied"),
                  () => toast("Could not copy"),
                )
              }
            >
              Copy the link
            </button>
            <button className="btn primary lg grow" onClick={() => printNode(<Poster address={address()} />, "page")}>
              Print
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function TableCodes({ address }: { address: (table: string) => string }) {
  const { tables, settings } = usePos.getState();
  return (
    <div className="codes">
      {tables.map((t) => (
        <div key={t.id} className="code-card">
          <div className="code-name">{settings.businessName}</div>
          <QrCode text={address(t.id)} size={300} label={`Code for table ${t.name}`} />
          <div className="code-table">Table {t.name}</div>
          <div>Scan to see the menu and order</div>
        </div>
      ))}
    </div>
  );
}

function Poster({ address }: { address: string }) {
  const name = usePos.getState().settings.businessName;
  return (
    <div className="code-card poster">
      <div className="code-name">{name}</div>
      <QrCode text={address} size={600} label="Code for collection orders" />
      <div className="code-table">Order for collection</div>
      <div>Scan with your phone&apos;s camera</div>
    </div>
  );
}
