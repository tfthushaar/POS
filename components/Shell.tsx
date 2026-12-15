"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useDevice } from "@/lib/device";
import { useMe, useSession } from "@/lib/session";
import { usePos } from "@/lib/store";
import type { Role } from "@/lib/types";
import { ApprovalHost } from "./Approval";
import PinPad from "./PinPad";
import { PrintHost } from "./Print";
import { ToastHost } from "./ui";

const NAV: { href: string; label: string; roles: Role[] }[] = [
  { href: "/order", label: "Order", roles: ["manager", "server"] },
  { href: "/tables", label: "Tables", roles: ["manager", "server"] },
  { href: "/kitchen", label: "Kitchen", roles: ["manager", "server", "kitchen"] },
  { href: "/orders", label: "Orders", roles: ["manager", "server"] },
  { href: "/reports", label: "Reports", roles: ["manager"] },
  { href: "/setup", label: "Setup", roles: ["manager"] },
];

const ROLE_LABEL: Record<Role, string> = { manager: "Manager", server: "Server", kitchen: "Kitchen" };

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

  const links = me ? NAV.filter((n) => n.roles.includes(me.role)) : [];
  const allowed = links.some((l) => pathname.startsWith(l.href));

  useEffect(() => {
    if (ready && me && !allowed && links[0]) router.replace(links[0].href);
  }, [ready, me, allowed, links, router]);

  if (!ready) return null;
  if (!me) return <Lock />;

  return (
    <>
      <div className="app">
        <header className="bar">
          <div className="brand">{businessName}</div>
          <nav className="nav">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className={pathname.startsWith(l.href) ? "on" : ""}>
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
      <ApprovalHost />
      <ToastHost />
      <PrintHost />
    </>
  );
}

function Lock() {
  const staff = usePos((s) => s.staff);
  const name = usePos((s) => s.settings.businessName);
  const signIn = useSession((s) => s.signIn);
  return (
    <div className="lock">
      <div className="lock-inner">
        <div className="col" style={{ alignItems: "center", gap: 4 }}>
          <div className="h1">{name}</div>
          <div className="mute">Enter your PIN</div>
        </div>
        <PinPad
          check={(pin) => {
            const s = staff.find((x) => x.pin === pin);
            if (!s) return false;
            signIn(s.id);
            return true;
          }}
        />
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
