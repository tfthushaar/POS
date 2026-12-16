"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { now } from "@/lib/clock";
import { watchProblems } from "@/lib/problems";
import { useDevice } from "@/lib/device";
import { askVenue, openWelcome, start, useLink, venueInfo } from "@/lib/engine";
import { customerTable } from "@/lib/guest-here";
import { DEMO } from "@/lib/mode";
import { clock, plural } from "@/lib/orders";
import { useMe, useSession } from "@/lib/session";
import { usePos } from "@/lib/store";
import type { Role, Staff } from "@/lib/types";
import { ApprovalHost } from "./Approval";
import { DemoGuideHost, openGuide } from "./DemoGuide";
import { GuestAlerts, InboxButton, InboxHost, useWaiting } from "./Inbox";
import PinPad from "./PinPad";
import { openCustomer, openDevice, TogetherHost, useAsking } from "./Together";
import { PrintHost } from "./Print";
import { BUILD } from "@/lib/sync-types";
import { layered, PHONE, useGlide, useMedia } from "./motion";
import { Field, Menu, Modal, Side, toast, ToastHost, Toggle } from "./ui";
import Welcome, { Page } from "./Welcome";

const NAV: (Screen & { roles: Role[] })[] = [
  { href: "/order", label: "Order", roles: ["manager", "server"] },
  { href: "/tables", label: "Tables", roles: ["manager", "server"] },
  { href: "/kitchen", label: "Kitchen", roles: ["manager", "server", "kitchen"] },
  { href: "/orders", label: "Orders", roles: ["manager", "server"] },
  { href: "/reports", label: "Reports", roles: ["manager"] },
  { href: "/setup", label: "Setup", roles: ["manager"] },
];

const ROLE_LABEL: Record<Role, string> = { manager: "Manager", server: "Server", kitchen: "Kitchen" };

/** True when `path` is the screen `href` or a page inside it. "/orders" is not inside "/order". */
function within(path: string, href: string): boolean {
  return path === href || path.startsWith(href + "/");
}

export default function Shell({ children }: { children: ReactNode }) {
  const stage = useLink((s) => s.stage);
  const ready = stage === "ready";
  const me = useMe();
  const theme = useDevice((s) => s.theme);
  const businessName = usePos((s) => s.settings.businessName);
  const demo = usePos((s) => !!s.settings.demo);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(start, []);
  useEffect(watchProblems, []);

  // Another window on this device changed how this device is set up.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === "pos-device") void useDevice.persist.rehydrate();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // The strip around the page, where a phone shows the time, belongs to it as well.
    for (const m of document.querySelectorAll("meta[name=theme-color]")) m.setAttribute("content", theme === "dark" ? "#131313" : "#ffffff");
  }, [theme]);

  // Lets the till open with no internet once it has been loaded here before.
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      // Named after the release, so a new one saves fresh copies of every page.
      navigator.serviceWorker.register(`/sw.js?v=${BUILD}`).catch(() => {});
    }
  }, []);

  useUpdate(ready);
  useIdleLock(!!me && me.role !== "kitchen" && !within(pathname, "/kitchen"));

  const links = me ? NAV.filter((n) => n.roles.includes(me.role)) : [];
  const allowed = links.some((l) => within(pathname, l.href));

  useEffect(() => {
    if (ready && me && !allowed && links[0]) router.replace(links[0].href);
  }, [ready, me, allowed, links, router]);

  const inKitchen = me?.role === "kitchen" || within(pathname, "/kitchen");
  const hosts = (
    <>
      <GuestAlerts quiet={inKitchen} />
      <InboxHost />
      <DemoGuideHost />
      <TogetherHost />
      <ApprovalHost />
      <ToastHost />
      <PrintHost />
    </>
  );
  if (stage === "loading") return <div className="lock mute opening">Opening</div>;
  if (stage === "unreachable")
    return <Page title="Waiting for the internet" sub="This device has no saved copy of your restaurant yet, so it needs the internet once. It keeps trying by itself." />;
  if (stage === "welcome")
    return (
      <>
        <Welcome />
        {hosts}
      </>
    );
  if (!me)
    return (
      <>
        <Lock />
        {hosts}
      </>
    );

  return (
    <>
      <div className="app">
        <Bar me={me} name={businessName} links={links} guide={(DEMO || demo) && me.role !== "kitchen"} />
        <main className="main">{allowed ? children : null}</main>
      </div>
      {hosts}
    </>
  );
}

interface Screen {
  href: string;
  label: string;
}

/** Where you are, where else you can go, and who is signed in. A phone keeps all but the first in a sidebar. */
function Bar({ me, name, links, guide }: { me: Staff; name: string; links: Screen[]; guide: boolean }) {
  const pathname = usePathname();
  const phone = useMedia(PHONE);
  const tight = useMedia("(max-width: 860px), (max-height: 500px)"); // no room for Lock beside the name
  const here = links.find((l) => within(pathname, l.href));
  const nav = useGlide<HTMLElement>(`${here?.href}/${links.length}/${phone}`);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const theme = useDevice((s) => s.theme);
  const setTheme = useDevice((s) => s.setTheme);
  const onDuty = usePos((s) => s.shifts.some((x) => x.staffId === me.id && x.end == null));
  const locale = usePos((s) => s.settings.locale);
  const lock = () => useSession.getState().signOut();
  const punch = () => toast(`Clocked ${usePos.getState().clock(me.id)} at ${clock(now(), locale)}`);
  const dark = theme === "dark";

  return (
    <header className="bar">
      {phone ? (
        <button type="button" className="btn ghost bars" aria-haspopup="dialog" aria-label={`Menu. You are on ${here?.label ?? "the till"}`} onClick={() => setOpen(true)}>
          {here?.label}
        </button>
      ) : (
        <>
          <div className="brand cut">{name}</div>
          <nav className="nav glide" ref={nav} aria-label="Screens">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className={l === here ? "on" : ""} aria-current={l === here ? "page" : undefined}>
                {l.label}
              </Link>
            ))}
          </nav>
        </>
      )}
      <div className="who">
        {me.role !== "kitchen" && <InboxButton />}
        <LinkState />
        {guide && (
          <button type="button" className="btn sm" onClick={openGuide}>
            What to try
          </button>
        )}
        {!phone && (
          <>
            <Menu
              className="ghost sm"
              label={me.name}
              title={`${me.name}, ${ROLE_LABEL[me.role]}`}
              items={[
                { label: onDuty ? "Clock out" : "Clock in", run: punch },
                { label: dark ? "Light screen" : "Dark screen", run: () => setTheme(dark ? "light" : "dark") },
                ...(tight ? [{ label: "Lock", note: "The next person signs in with their PIN", run: lock }] : []),
              ]}
            />
            {!tight && (
              <button type="button" className="btn ghost sm" onClick={lock}>
                Lock
              </button>
            )}
          </>
        )}
      </div>

      {open && (
        <Side
          title={name}
          sub={`${me.name} · ${ROLE_LABEL[me.role]}`}
          onClose={close}
          foot={
            <>
              <div className="side-row">
                <div className="grow">
                  <Toggle on={dark} onChange={(v) => setTheme(v ? "dark" : "light")}>
                    Dark screen
                  </Toggle>
                </div>
              </div>
              <button type="button" className="side-row" onClick={() => { close(); punch(); }}>
                {onDuty ? "Clock out" : "Clock in"}
              </button>
              <button type="button" className="side-row" onClick={lock}>
                Lock
              </button>
            </>
          }
        >
          <nav aria-label="Screens">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="side-row" aria-current={l === here ? "page" : undefined} onClick={close}>
                {l.label}
              </Link>
            ))}
          </nav>
        </Side>
      )}
    </header>
  );
}

/** Says something only when there is something to know: no internet, no room left, or a new version. */
function LinkState() {
  const { venue, online, waiting, update, full } = useLink();
  if (full) {
    return (
      <span className="tag inv" title="Link this device in Setup, Devices, or export and clear old data">
        Storage full
      </span>
    );
  }
  if (venue && !online) {
    return (
      <span className="tag inv" role="status" title="Everything still works. It is sent as soon as the internet is back.">
        {waiting ? `Offline · ${waiting} to send` : "Offline"}
      </span>
    );
  }
  if (update) {
    return (
      <button type="button" className="btn sm" onClick={() => location.reload()}>
        Update
      </button>
    );
  }
  return null;
}

/**
 * Moves to a new version by itself when nobody is in the middle of something. Once per version, so a slow release
 * cannot make it loop. During a trading day it waits until the screen has been left for hours, because a page that
 * has just reloaded may not make a sound until it is touched, and a kitchen would miss its next ticket. The Update
 * button is there for anyone who wants it sooner.
 */
function useUpdate(ready: boolean) {
  const update = useLink((s) => s.update);
  useEffect(() => {
    if (!ready || !update) return;
    let last = Date.now();
    const touch = () => (last = Date.now());
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("keydown", touch, { passive: true });
    const t = setInterval(() => {
      const { online } = useLink.getState();
      const { staffId, orderId } = useSession.getState();
      const quiet = Date.now() - last;
      const wait = usePos.getState().currentDayId ? 4 * 3600_000 : staffId ? 180_000 : 10_000;
      if (!online || orderId || quiet < wait || layered()) return;
      if (sessionStorage.getItem("pos-updated") === update) return;
      sessionStorage.setItem("pos-updated", update);
      location.reload();
    }, 5000);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      clearInterval(t);
    };
  }, [ready, update]);
}

/** Signs out after the minutes set for this device with no touch, click or key. */
function useIdleLock(active: boolean) {
  const minutes = useDevice((s) => s.autoLockMin);
  useEffect(() => {
    if (!active || minutes <= 0) return;
    let last = Date.now();
    const touch = () => (last = Date.now());
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    const t = setInterval(() => {
      if (Date.now() - last >= minutes * 60000) useSession.getState().signOut();
    }, 5000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      clearInterval(t);
    };
  }, [active, minutes]);
}

function Lock() {
  const staff = usePos((s) => s.staff);
  const name = usePos((s) => s.settings.businessName);
  const locale = usePos((s) => s.settings.locale);
  const demo = usePos((s) => !!s.settings.demo);
  const venue = useLink((s) => s.venue);
  const online = useLink((s) => s.online);
  const waiting = useLink((s) => s.waiting);
  const fromGuests = useWaiting();
  const [forgot, setForgot] = useState(false);
  const [canLink, setCanLink] = useState(false);
  useEffect(() => {
    if (demo) void venueInfo().then((v) => setCanLink(!!v?.available));
  }, [demo]);
  const asking = useAsking();
  const signIn = useSession((s) => s.signIn);
  const router = useRouter();
  const [clocking, setClocking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  // The message from clocking stays a few seconds, then the screen is ready for the next person.
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => {
      setSaid(null);
      setClocking(false);
    }, 4000);
    return () => clearTimeout(t);
  }, [said]);

  function enter(s: Staff) {
    signIn(s.id);
    // Only nudge people who clock in at all, so places that do not track hours never see it.
    const { shifts } = usePos.getState();
    const on = (list: typeof shifts) => list.some((x) => x.staffId === s.id && x.end == null);
    if (!shifts.some((x) => x.staffId === s.id) || on(shifts)) return;
    toast("You are not clocked in", {
      label: "Clock in",
      run: () => {
        if (!on(usePos.getState().shifts)) usePos.getState().clock(s.id);
      },
    });
  }

  return (
    <div className="lock">
      <div className="lock-inner">
        {demo && (
          <div className="col" style={{ gap: 8, width: "100%" }}>
            <div className="mute" style={{ textAlign: "center" }}>Try it as</div>
            <div className="roles">
              {staff.filter((s) => staff.find((x) => x.role === s.role) === s).map((s) => (
                <button
                  type="button"
                  key={s.id}
                  className="btn"
                  onClick={() => {
                    router.replace(s.role === "kitchen" ? "/kitchen" : "/order");
                    enter(s);
                  }}
                >
                  <span>{ROLE_LABEL[s.role]}</span>
                  <span className="mute num">PIN {s.pin}</span>
                </button>
              ))}
              <a
                className="btn"
                href="/customer"
                target="_blank"
                rel="noreferrer"
                onClick={(e) => {
                  if (!canLink) return;
                  e.preventDefault();
                  openCustomer(customerTable());
                }}
              >
                <span>Customer</span>
                <span className="mute">On their own phone</span>
              </a>
            </div>
            {canLink && (
              <button type="button" className="link" style={{ alignSelf: "center", marginTop: 4 }} onClick={openDevice}>
                Link a phone, tablet or computer to this one
              </button>
            )}
          </div>
        )}
        <div className="col" style={{ alignItems: "center", gap: 4 }}>
          <h1 className="h1">{name}</h1>
          <div className={said ? "strong" : "mute"} role="status">
            {said ?? (clocking ? "Enter your PIN to clock in or out" : "Enter your PIN")}
          </div>
        </div>
        <PinPad
          listen={!forgot && !asking}
          check={(pin) => {
            const s = staff.find((x) => x.pin === pin);
            if (!s) return false;
            const act = usePos.getState();
            if (clocking) {
              const dir = act.clock(s.id);
              setSaid(`${s.name} clocked ${dir} at ${clock(now(), locale)}`);
              return true;
            }
            enter(s);
            return true;
          }}
        />
        <div className="row wrap" style={{ justifyContent: "center" }}>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setClocking(!clocking);
              setSaid(null);
            }}
          >
            {clocking ? "Back to sign in" : "Clock in or out"}
          </button>
          {!demo && !clocking && (
            <button type="button" className="btn ghost" onClick={() => setForgot(true)}>
              Forgot PIN
            </button>
          )}
        </div>
        {fromGuests > 0 && (
          <div className="alert" role="status">
            {fromGuests} from guests waiting
          </div>
        )}
        {venue && !online && (
          <div className="mute small" role="status">
            {waiting ? `Offline. ${plural(waiting, "change")} will be sent later.` : "Offline. The till still works."}
          </div>
        )}
        {demo && !venue && !DEMO && (
          <button type="button" className="link" onClick={openWelcome}>
            Set up my own restaurant
          </button>
        )}
      </div>
      {forgot && <ForgotPin onClose={() => setForgot(false)} />}
    </div>
  );
}

/** A manager can see everyone's PIN in Setup. For the only manager, the recovery code does the same. */
function ForgotPin({ onClose }: { onClose: () => void }) {
  const staff = usePos((s) => s.staff);
  const venue = useLink((s) => s.venue);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);

  if (shown) {
    return (
      <Modal title="Manager PINs" onClose={onClose}>
        <div className="kv">
          {staff
            .filter((s) => s.role === "manager")
            .map((s) => (
              <div key={s.id}>
                <span>{s.name}</span>
                <span className="num strong">{s.pin}</span>
              </div>
            ))}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Forgot your PIN?" onClose={onClose}>
      <div>Ask a manager. They can see it and change it in Setup, Staff.</div>
      {venue && (
        <form
          className="col"
          style={{ gap: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            askVenue({ do: "prove", code })
              .then(
                () => setShown(true),
                (err: Error) => setError(err.message),
              )
              .finally(() => setBusy(false));
          }}
        >
          <Field label="Managers: your recovery code" hint="The long code you kept when the restaurant was set up">
            <input className="input num" autoComplete="off" autoCapitalize="characters" maxLength={24} value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          {error && (
            <div className="note" role="alert">
              {error}
            </div>
          )}
          <button className="btn primary lg" disabled={busy || code.replace(/[^a-z0-9]/gi, "").length !== 16}>
            Show manager PINs
          </button>
        </form>
      )}
    </Modal>
  );
}
