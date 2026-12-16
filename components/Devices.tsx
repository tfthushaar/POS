"use client";

import { useCallback, useEffect, useState } from "react";
import { now } from "@/lib/clock";
import { download } from "@/lib/csv";
import { useDevice } from "@/lib/device";
import { askVenue, filedDay, filedDays, leaveVenue, openWelcome, shareVenue, useLink, venueInfo } from "@/lib/engine";
import { DEMO } from "@/lib/mode";
import { plural } from "@/lib/orders";
import { useMe, useNow } from "@/lib/session";
import { usePos } from "@/lib/store";
import { approve } from "./Approval";
import { QrCode } from "./QrCode";
import { Field, Group, Modal, Seg, toast } from "./ui";
import { RecoveryCode } from "./Welcome";

interface Linked {
  id: string;
  name: string;
  createdAt: number;
  seenAt: number;
  me: boolean;
}

const sorry = (e: unknown) => toast(e instanceof Error ? e.message : "Something went wrong. Try again.");

export default function Devices() {
  const theme = useDevice((s) => s.theme);
  const setTheme = useDevice((s) => s.setTheme);
  const autoLock = useDevice((s) => s.autoLockMin);
  const setAutoLock = useDevice((s) => s.setAutoLock);
  return (
    <>
      <LinkedDevices />
      <Group title="This screen" note="Dark suits a kitchen. It only changes this device.">
        <Seg label="Colours" value={theme} onChange={setTheme} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        <a className="btn" href="/kitchen" target="_blank" rel="noreferrer">
          Open the kitchen screen in a new window
        </a>
      </Group>
      <Group title="Lock when idle" note="On a shared till, the next person signs in with their own PIN. The kitchen screen never locks.">
        <Seg<number> label="Lock when idle" value={autoLock} onChange={setAutoLock} options={[{ value: 0, label: "Never" }, ...[1, 2, 5, 10].map((n) => ({ value: n, label: `${n} min` }))]} />
      </Group>
      <DataGroup />
    </>
  );
}

function LinkedDevices() {
  const venue = useLink((s) => s.venue);
  const online = useLink((s) => s.online);
  const name = usePos((s) => s.settings.businessName);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [list, setList] = useState<Linked[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [edit, setEdit] = useState<Linked | null>(null);
  const time = useNow(30_000);
  const me = useMe()!;

  useEffect(() => {
    void venueInfo().then((v) => setAvailable(v?.available ?? null));
  }, []);

  const load = useCallback(() => askVenue<Linked[]>({ do: "devices" }).then(setList, () => {}), []);
  useEffect(() => {
    if (venue) void load();
  }, [venue, online, load]);

  async function share() {
    setBusy(true);
    try {
      const code = await shareVenue();
      if (!DEMO) setRecovery(code); // nothing in the demo is worth recovering
      setLinking(true);
    } catch (e) {
      sorry(e);
    }
    setBusy(false);
  }

  if (!venue) {
    return (
      <Group title="Use more than one device" note="Take orders on a phone, cook from a tablet, pay at the till. Every device shows the same thing within a second.">
        {available === false ? (
          <div className="mute">Linking other devices is not switched on for this server yet. Everything is kept in this browser, and windows on this device stay in step with each other.</div>
        ) : (
          <>
            <button type="button" className="btn primary" disabled={busy || available === null} onClick={() => void share()}>
              {busy ? "Getting ready" : "Link another device"}
            </button>
            {available === null && <div className="mute small">This needs the internet.</div>}
          </>
        )}
      </Group>
    );
  }

  const ago = (d: Linked) => {
    if (d.me) return "This device";
    const min = Math.round((time - d.seenAt) / 60_000);
    if (min < 15) return "In use now";
    if (min < 60) return `${min} minutes ago`;
    if (min < 48 * 60) return `${plural(Math.round(min / 60), "hour")} ago`;
    return `${Math.round(min / 1440)} days ago`;
  };

  return (
    <Group title="Linked devices" note={online ? "Everything here is shared between them. Each keeps working if the internet drops." : "No internet right now. This till keeps working and catches up by itself."}>
      <div className="list">
        {(list ?? []).map((d) => (
          <button key={d.id} type="button" className="list-row two" onClick={() => setEdit(d)}>
            <span>{d.name}</span>
            <span className="mute small">{ago(d)}</span>
          </button>
        ))}
      </div>
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={!online} onClick={() => setLinking(true)}>
          Link another device
        </button>
        {!DEMO && (
          <button
            type="button"
            className="btn"
            disabled={!online}
            onClick={async () => {
              const ok = await approve({ title: "Make a new recovery code?", detail: "The old one stops working.", reasons: [], needManager: true, confirm: true, okLabel: "Make a new code", hold: 900, me });
              if (!ok) return;
              await askVenue<{ recovery: string }>({ do: "recovery" }).then((r) => setRecovery(r.recovery), sorry);
            }}
          >
            New recovery code
          </button>
        )}
      </div>

      {linking && (
        <LinkModal
          known={list}
          onClose={() => {
            setLinking(false);
            void load();
          }}
          onJoined={setList}
        />
      )}
      {recovery && !linking && (
        <Modal
          title="Recovery code"
          onClose={() => setRecovery(null)}
          foot={
            <button type="button" className="btn primary lg" onClick={() => setRecovery(null)}>
              I have kept it safe
            </button>
          }
        >
          <RecoveryCode code={recovery} business={name} />
        </Modal>
      )}
      {edit && (
        <DeviceModal
          device={edit}
          onClose={() => setEdit(null)}
          onChange={(next) => {
            setList(next);
            setEdit(null);
          }}
        />
      )}
    </Group>
  );
}

/** Shows a code for the next ten minutes and says so the moment another device has used it. */
export function LinkModal({ known, onClose, onJoined }: { known: Linked[] | null; onClose: () => void; onJoined: (l: Linked[]) => void }) {
  const [code, setCode] = useState<{ code: string; until: number } | null>(null);
  const [error, setError] = useState("");
  const [before, setBefore] = useState<Set<string> | null>(known ? new Set(known.map((d) => d.id)) : null);
  const time = useNow(1000);
  const left = code ? Math.max(1, Math.round((code.until - time) / 60_000)) : 0;
  const over = !!code && code.until <= time;

  const fresh = useCallback(() => {
    setCode(null);
    setError("");
    askVenue<{ code: string; until: number }>({ do: "code" }).then(setCode, (e: Error) => setError(e.message));
  }, []);
  useEffect(fresh, [fresh]);

  useEffect(() => {
    let off = false;
    const look = () =>
      askVenue<Linked[]>({ do: "devices" }).then(
        (l) => {
          if (off) return;
          if (!before) return setBefore(new Set(l.map((d) => d.id)));
          const added = l.find((d) => !before.has(d.id));
          if (!added) return;
          onJoined(l);
          toast(`${added.name} is linked`);
          onClose();
        },
        () => {},
      );
    if (!before) void look();
    const t = setInterval(() => void look(), 2500);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, [before, onClose, onJoined]);

  const link = typeof location === "undefined" ? "" : `${location.origin}/join`;
  return (
    <Modal
      title="Link another device"
      sub="Point the other device's camera at this."
      onClose={onClose}
      foot={
        (error || over) && (
          <button type="button" className="btn primary lg" onClick={fresh}>
            Make a new code
          </button>
        )
      }
    >
      {error ? (
        <div className="note">{error}</div>
      ) : !code ? (
        <div className="empty">Making a code</div>
      ) : over ? (
        <div className="empty">This code has run out.</div>
      ) : (
        <>
          <QrCode text={`${link}?code=${code.code}`} size={208} label="Code to link another device" />
          <div className="col tight" style={{ textAlign: "center" }}>
            <div className="mute small">
              Or open <span className="strong">{link.replace(/^https?:\/\//, "")}</span> on it and type
            </div>
            <div className="num code-big">{`${code.code.slice(0, 3)} ${code.code.slice(3)}`}</div>
            <div className="mute small">Works for {plural(left, "more minute", "more minutes")}</div>
          </div>
        </>
      )}
    </Modal>
  );
}

function DeviceModal({ device, onClose, onChange }: { device: Linked; onClose: () => void; onChange: (l: Linked[]) => void }) {
  const [name, setName] = useState(device.name);
  const [busy, setBusy] = useState(false);
  const me = useMe()!;

  async function run(body: object) {
    setBusy(true);
    await askVenue<Linked[]>(body).then(onChange, sorry);
    setBusy(false);
  }

  async function remove() {
    const waiting = useLink.getState().waiting;
    const ok = await approve({
      title: device.me ? "Remove this device?" : `Remove ${device.name}?`,
      detail: device.me
        ? waiting
          ? `${plural(waiting, "change")} made here ${waiting === 1 ? "has" : "have"} not been sent yet and will be lost.`
          : "The restaurant's data is cleared from it. Everything stays on your other devices and online."
        : "It stops showing your restaurant straight away. You can link it again later.",
      reasons: [],
      needManager: true,
      confirm: true,
      okLabel: "Remove",
      hold: 1000,
      me,
    });
    if (!ok) return;
    if (!device.me) return run({ do: "remove", id: device.id });
    setBusy(true);
    await leaveVenue().catch(sorry);
    setBusy(false);
  }

  return (
    <Modal
      title={device.me ? "This device" : "Linked device"}
      sub={`Linked ${new Date(device.createdAt).toLocaleDateString()}`}
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn lg" disabled={busy} onClick={() => void remove()}>
            Remove
          </button>
          <button type="button" className="btn primary lg" disabled={busy || !name.trim()} onClick={() => (name.trim() === device.name ? onClose() : void run({ do: "rename", id: device.id, name: name.trim() }))}>
            Save
          </button>
        </>
      }
    >
      <Field label="Name">
        <input className="input" maxLength={60} placeholder="Kitchen tablet" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
    </Modal>
  );
}

function DataGroup() {
  const demo = usePos((s) => !!s.settings.demo);
  const venue = useLink((s) => s.venue);
  const [busy, setBusy] = useState(false);
  const me = useMe()!;

  async function exportData() {
    setBusy(true);
    const s = usePos.getState();
    const out = {
      settings: s.settings, categories: s.categories, items: s.items, modifierGroups: s.modifierGroups, tables: s.tables,
      staff: s.staff.map(({ pin: _, ...rest }) => rest), orders: [...s.orders], days: [...s.days], shifts: s.shifts, guests: s.guests, bookings: s.bookings,
    };
    try {
      for (const d of venue ? await filedDays() : []) {
        const f = await filedDay(d.id);
        if (!f || out.days.some((x) => x.id === f.day.id)) continue;
        out.days.push(f.day);
        out.orders.push(...f.orders);
      }
    } catch (e) {
      setBusy(false);
      return sorry(e);
    }
    download(`pos-export-${new Date(now()).toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
    setBusy(false);
  }

  return (
    <Group
      title="Data"
      note={
        venue
          ? "Saved online and on each linked device. Days older than two weeks of trading are kept online only, without guests' names and numbers."
          : "Everything is stored in this browser, so the till keeps working without internet. Clearing the browser's data would erase it."
      }
    >
      <div className="row wrap">
        <button type="button" className="btn" disabled={busy} onClick={() => void exportData()}>
          {busy ? "Getting everything" : "Export all data"}
        </button>
        {demo && !venue && !DEMO && (
          <button type="button" className="btn" onClick={openWelcome}>
            Set up my own restaurant
          </button>
        )}
        {demo && !venue && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const ok = await approve({ title: "Reset to the demo restaurant?", detail: "Every order, menu change and setting on this device is replaced.", reasons: [], needManager: true, confirm: true, okLabel: "Reset", hold: 1000, me });
              if (!ok) return;
              usePos.getState().resetDemo();
              toast("Demo data restored");
            }}
          >
            Reset demo data
          </button>
        )}
      </div>
    </Group>
  );
}
