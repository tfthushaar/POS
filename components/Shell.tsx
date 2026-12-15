"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useDevice } from "@/lib/device";
import { clock } from "@/lib/orders";
import { useMe, useSession } from "@/lib/session";
import { usePos } from "@/lib/store";
import type { Role } from "@/lib/types";
import { ApprovalHost } from "./Approval";
import PinPad from "./PinPad";
import { PrintHost } from "./Print";
import { toast, ToastHost } from "./ui";

const NAV: { href: string; label: string; roles: Role[] }[] = [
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
  const [ready, setReady] = useState(false);
  const me = useMe();
  const theme = useDevice((s) => s.theme);
  const businessName = usePos((s) => s.settings.businessName);
  const pathname = usePathname();
  const router = useRouter();

  // Everything lives in this browser's storage, so render nothing until it is read.
  useEffect(() => setReady(true), []);

  // Another tab or window on this device changed the data: load it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === "pos-data") void usePos.persist.rehydrate();
      if (e.key === "pos-device") void useDevice.persist.rehydrate();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Lets the till open with no internet once it has been loaded here before.
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  useIdleLock(!!me && me.role !== "kitchen" && !within(pathname, "/kitchen"));

  const links = me ? NAV.filter((n) => n.roles.includes(me.role)) : [];
  const allowed = links.some((l) => within(pathname, l.href));

  useEffect(() => {
    if (ready && me && !allowed && links[0]) router.replace(links[0].href);
  }, [ready, me, allowed, links, router]);

  if (!ready) return null;

  const hosts = (
    <>
      <ApprovalHost />
      <ToastHost />
      <PrintHost />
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
        <header className="bar">
          <div className="brand">{businessName}</div>
          <nav className="nav">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className={within(pathname, l.href) ? "on" : ""}>
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="who">
            <span className="name mute small">
              {me.name} · {ROLE_LABEL[me.role]}
            </span>
            <button className="btn ghost sm" onClick={() => useSession.getState().signOut()}>
              Lock
            </button>
          </div>
        </header>
        <main className="main">{allowed ? children : null}</main>
      </div>
      {hosts}
    </>
  );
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
  const signIn = useSession((s) => s.signIn);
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

  return (
    <div className="lock">
      <div className="lock-inner">
        <div className="col" style={{ alignItems: "center", gap: 4 }}>
          <div className="h1">{name}</div>
          <div className={said ? "strong" : "mute"} role="status">
            {said ?? (clocking ? "Enter your PIN to clock in or out" : "Enter your PIN")}
          </div>
        </div>
        <PinPad
          check={(pin) => {
            const s = staff.find((x) => x.pin === pin);
            if (!s) return false;
            const act = usePos.getState();
            if (clocking) {
              const dir = act.clock(s.id);
              setSaid(`${s.name} clocked ${dir} at ${clock(Date.now(), locale)}`);
              return true;
            }
            signIn(s.id);
            // Only nudge people who clock in at all, so places that do not track hours never see it.
            const tracked = act.shifts.some((x) => x.staffId === s.id);
            const onShift = act.shifts.some((x) => x.staffId === s.id && x.end == null);
            if (tracked && !onShift) {
              toast("You are not clocked in", {
                label: "Clock in",
                run: () => {
                  if (!usePos.getState().shifts.some((x) => x.staffId === s.id && x.end == null)) usePos.getState().clock(s.id);
                },
              });
            }
            return true;
          }}
        />
        <button
          className="btn ghost"
          onClick={() => {
            setClocking(!clocking);
            setSaid(null);
          }}
        >
          {clocking ? "Back to sign in" : "Clock in or out"}
        </button>
        <div className="note" style={{ width: "100%" }}>
          <div className="small strong" style={{ color: "var(--fg)", marginBottom: 4 }}>
            Demo PINs
          </div>
          {staff.map((s) => (
            <div key={s.id} className="between small">
              <span>
                {s.name} · {ROLE_LABEL[s.role]}
              </span>
              <span className="num">{s.pin}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
