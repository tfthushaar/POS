"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { closeWelcome, hasData, joinVenue, replaceAll, shareVenue, venueInfo } from "@/lib/engine";
import { REGIONS } from "@/lib/regions";
import { createSeed, newRestaurant } from "@/lib/seed";
import { useSession } from "@/lib/session";
import type { Region } from "@/lib/regions";
import { selectAll } from "./motion";
import { printNode } from "./Print";
import { Field, toast } from "./ui";

// What a device shows before it belongs to a restaurant. One question at a time, and nothing here is
// final: every answer can be changed later in Setup.

type Step = "start" | "join" | "name" | "you" | "tables" | "menu" | "done";

const ORDER: Step[] = ["name", "you", "tables", "menu"];

export default function Welcome() {
  const [step, setStep] = useState<Step>("start");
  const [sync, setSync] = useState(false);
  const [name, setName] = useState("");
  const [region, setRegion] = useState<Region["code"]>("GB");
  const [person, setPerson] = useState("");
  const [pin, setPin] = useState("");
  const [tables, setTables] = useState(10);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    void venueInfo().then((v) => setSync(!!v?.available));
  }, []);

  const at = ORDER.indexOf(step);
  const back = () => setStep(at > 0 ? ORDER[at - 1] : "start");

  /** Makes the restaurant, saves it online when that is possible, and signs its manager in. */
  async function finish(menu: "example" | "empty") {
    if (busy) return;
    setBusy(true);
    const made = newRestaurant({ name: name.trim(), region, person: person.trim(), pin, tables, menu });
    useSession.getState().signOut(); // whoever was looking round the demo
    replaceAll(made.data);
    if (sync) {
      try {
        setRecovery(await shareVenue());
      } catch {
        // Not a reason to stop: it works on this device alone, and Setup offers to link it later.
      }
    }
    setBusy(false);
    useSession.getState().signIn(made.manager);
    setStep("done");
  }

  function open(path: string) {
    router.replace(path);
    closeWelcome();
  }

  if (step === "start") {
    return (
      <Page title="Welcome" sub="A calm, simple till for restaurants, cafes and bars.">
        <div className="col" style={{ gap: 10 }}>
          <button type="button" className="btn primary lg" onClick={() => setStep("name")}>
            Set up my restaurant
          </button>
          {sync && (
            <button type="button" className="btn lg" onClick={() => setStep("join")}>
              Join my restaurant with a code
            </button>
          )}
          <button
            type="button"
            className="btn lg"
            onClick={() => {
              if (!hasData()) replaceAll(createSeed());
              open("/order");
            }}
          >
            {hasData() ? "Back to the till" : "Look around a demo first"}
          </button>
        </div>
      </Page>
    );
  }

  if (step === "join") return <Join onBack={() => setStep("start")} />;

  if (step === "name") {
    return (
      <Question step={at} title="What is your restaurant called?" onBack={back} ok={!!name.trim()} onNext={() => setStep("you")}>
        <Field label="Name">
          <input className="input tall" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Country" hint="Sets the currency, tax and service charge to local rules">
          <select className="select tall" value={region} onChange={(e) => setRegion(e.target.value as Region["code"])}>
            {REGIONS.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
      </Question>
    );
  }

  if (step === "you") {
    return (
      <Question step={at} title="Who are you?" sub="You will be the manager. Add the rest of the team later." onBack={back} ok={!!person.trim() && /^\d{4}$/.test(pin)} onNext={() => setStep("tables")}>
        <Field label="Your first name">
          <input className="input tall" autoFocus maxLength={30} autoComplete="given-name" value={person} onChange={(e) => setPerson(e.target.value)} />
        </Field>
        <Field label="Choose a 4-digit PIN" hint="You type this to sign in">
          <input className="input tall num" style={{ textAlign: "left", letterSpacing: "0.3em" }} inputMode="numeric" autoComplete="off" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        </Field>
      </Question>
    );
  }

  if (step === "tables") {
    return (
      <Question step={at} title="How many tables do you have?" sub="They are numbered from 1. Names and seats can be changed later." onBack={back} ok onNext={() => setStep("menu")}>
        <div className="row" style={{ justifyContent: "center", gap: 20, padding: "8px 0" }}>
          <button type="button" className="btn lg" style={{ width: 64 }} aria-label="One less" disabled={tables === 0} onClick={() => setTables(tables - 1)}>
            &minus;
          </button>
          <input
            className="input num tall"
            style={{ width: 96, textAlign: "center", fontSize: 24 }}
            inputMode="numeric"
            aria-label="Tables"
            value={tables}
            onChange={(e) => setTables(Math.min(200, Number(e.target.value.replace(/\D/g, "")) || 0))}
            onFocus={selectAll}
          />
          <button type="button" className="btn lg" style={{ width: 64 }} aria-label="One more" disabled={tables === 200} onClick={() => setTables(tables + 1)}>
            +
          </button>
        </div>
        {tables === 0 && <div className="mute small" style={{ textAlign: "center" }}>No tables: counter and takeaway only.</div>}
      </Question>
    );
  }

  if (step === "menu") {
    return (
      <Page title="Start with a menu" sub="You can paste your own menu in a moment and it is read for you." step={at} onBack={back}>
        <div className="col" style={{ gap: 10 }}>
          <button type="button" className="btn primary lg" disabled={busy} onClick={() => void finish("empty")}>
            {busy ? "Setting up" : "I will add my own menu"}
          </button>
          <button type="button" className="btn lg" disabled={busy} onClick={() => void finish("example")}>
            Use an example menu for now
          </button>
        </div>
      </Page>
    );
  }

  return (
    <Page title={`${name.trim()} is ready`} sub={recovery ? "It is saved online, so other tablets and phones can join." : undefined}>
      {recovery && <RecoveryCode code={recovery} business={name.trim()} />}
      <div className="col" style={{ gap: 10 }}>
        <button type="button" className="btn primary lg" onClick={() => open("/setup")}>
          See what to do next
        </button>
        <button type="button" className="btn lg" onClick={() => open("/order")}>
          Go to the till
        </button>
      </div>
    </Page>
  );
}

/** The long code that opens the restaurant again when every device is gone. Shown once. */
export function RecoveryCode({ code, business }: { code: string; business: string }) {
  return (
    <div className="col keep">
      <div className="strong">Write down this recovery code</div>
      <div className="num code-text">{code}</div>
      <div className="mute small">If every device is lost or broken, this opens your restaurant on a new one. Keep it somewhere safe, not on the till.</div>
      <div className="row">
        <button
          type="button"
          className="btn sm"
          onClick={() =>
            navigator.clipboard.writeText(code).then(
              () => toast("Copied"),
              () => toast("Could not copy. Write it down instead."),
            )
          }
        >
          Copy
        </button>
        <button
          type="button"
          className="btn sm"
          onClick={() =>
            printNode(
              <div className="receipt">
                <h3>{business}</h3>
                <div className="c">Recovery code for the till</div>
                <hr />
                <div className="c big">{code}</div>
                <hr />
                <div className="c">Keep this somewhere safe. Anyone with it can open the till.</div>
                <div className="c">
                  {location.host}/join
                </div>
              </div>,
            )
          }
        >
          Print
        </button>
      </div>
    </div>
  );
}

/** Joins a restaurant that is already running on another device. */
export function Join({ code: given = "", onBack, warn }: { code?: string; onBack?: () => void; warn?: string }) {
  const [code, setCode] = useState(given);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const size = code.replace(/[^a-z0-9]/gi, "").length;
  const ok = /^\D*(\d\D*){6}$/.test(code) || size === 16;

  async function go() {
    setBusy(true);
    setError("");
    try {
      await joinVenue(code);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  return (
    <Page title="Join your restaurant" sub={given ? "Your code is filled in. Tap Join and this device is linked." : "On a device that is already set up, open Setup, Devices and tap Link another device."} onBack={onBack}>
      <form
        className="col"
        style={{ gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok && !busy) void go();
        }}
      >
        <Field label="Code" hint="Six digits, or your recovery code">
          <input className="input tall num" style={{ textAlign: "center", fontSize: 22, letterSpacing: size > 6 ? 0 : "0.2em" }} autoFocus={!given} autoComplete="one-time-code" autoCapitalize="characters" maxLength={24}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError("");
            }}
          />
        </Field>
        {warn && <div className="note">{warn}</div>}
        {error && (
          <div className="note" role="alert">
            {error}
          </div>
        )}
        <button className="btn primary lg" disabled={!ok || busy}>
          {busy ? "Joining" : "Join"}
        </button>
      </form>
    </Page>
  );
}

function Question(props: { step: number; title: string; sub?: string; ok: boolean; onBack: () => void; onNext: () => void; children: ReactNode }) {
  return (
    <Page title={props.title} sub={props.sub} step={props.step} onBack={props.onBack}>
      <form
        className="col"
        style={{ gap: 18 }}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (props.ok) props.onNext();
        }}
      >
        {props.children}
        <button className="btn primary lg" disabled={!props.ok}>
          Next
        </button>
      </form>
    </Page>
  );
}

export function Page(props: { title: string; sub?: string; step?: number; onBack?: () => void; children?: ReactNode }) {
  return (
    <main className="lock first">
      <div className="col first-in">
        {(props.onBack || props.step !== undefined) && (
          <div className="between">
            {props.onBack ? (
              <button type="button" className="btn ghost sm" style={{ marginLeft: -10 }} onClick={props.onBack}>
                Back
              </button>
            ) : (
              <span />
            )}
            {props.step !== undefined && <span className="mute small">{`${props.step + 1} of ${ORDER.length}`}</span>}
          </div>
        )}
        <div className="col tight">
          <h1 className="h1">{props.title}</h1>
          {props.sub && <div className="mute">{props.sub}</div>}
        </div>
        {props.children}
      </div>
    </main>
  );
}
