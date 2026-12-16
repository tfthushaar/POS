"use client";

import { useEffect, useState } from "react";
import { useDevice } from "@/lib/device";
import { useLink, venueInfo } from "@/lib/engine";
import { usePos } from "@/lib/store";
import { printNode } from "./Print";
import { QrCode } from "./QrCode";
import { Field, Group, Modal, Seg, toast, Toggle } from "./ui";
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
      <Group title="Guests order from their own phone" note="They scan a code, choose, and send. It lands on your till at once. Nothing to install, and they pay as they do now.">
        <div className="toggles">
          <Toggle on={s.guestTables} onChange={(v) => set({ guestTables: v })} note="A code on each table">
            At the table
          </Toggle>
          <Toggle on={s.guestCollection} onChange={(v) => set({ guestCollection: v })} note="One code and link, for your window or website">
            For collection
          </Toggle>
        </div>
      </Group>

      {on && (
        <>
          <Group title="When an order arrives" note="One with an allergy always waits for staff.">
            <Seg<string>
              label="When an order arrives"
              value={s.guestAuto ? "auto" : "check"}
              onChange={(v) => set({ guestAuto: v === "auto" })}
              options={[
                { value: "check", label: "Staff check it" },
                { value: "auto", label: "Straight to the kitchen" },
              ]}
            />
            <Toggle on={sound} onChange={setSound}>
              Play a sound on this device
            </Toggle>
            {s.guestCollection && (
              <div className="form">
                <Field label="Collection is ready in (minutes)">
                  <input
                    className="input num"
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
              </div>
            )}
          </Group>

          <Group title="See it as a guest" note="Opens in a new window. Send an order and watch it arrive here.">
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
          </Group>

          <Group title="Codes to scan" note={venue ? "Each code belongs to one table. Renaming a table keeps its code working." : undefined}>
            {venue ? (
              <div className="row wrap">
                {s.guestTables && tables.length > 0 && (
                  <button type="button" className="btn primary" onClick={() => printNode(<TableCodes address={address} />, "page")}>
                    Print a code for every table
                  </button>
                )}
                {s.guestCollection && (
                  <button type="button" className="btn" onClick={() => setPoster(true)}>
                    Collection code and link
                  </button>
                )}
              </div>
            ) : canLink ? (
              <>
                <div className="mute">Guests&apos; phones reach your till through the internet, so the restaurant has to be saved online first. It takes one tap.</div>
                <button type="button" className="btn primary" onClick={() => go("devices")}>
                  Link this till
                </button>
              </>
            ) : (
              <div className="mute">Codes for guests&apos; phones need the online service, which is not switched on for this server yet. Seeing it as a guest above works without it.</div>
            )}
          </Group>
        </>
      )}

      {poster && (
        <Modal
          title="Collection"
          sub="For your window, website, or social pages"
          onClose={() => setPoster(false)}
          foot={
            <>
              <button
                type="button"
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
              <button type="button" className="btn primary lg" onClick={() => printNode(<Poster address={address()} />, "page")}>
                Print
              </button>
            </>
          }
        >
          <QrCode text={address()} size={208} label="Code for collection orders" />
          <div className="num small" style={{ textAlign: "center", overflowWrap: "anywhere" }}>
            {address()}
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
