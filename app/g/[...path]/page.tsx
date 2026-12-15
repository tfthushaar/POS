import type { Metadata, Viewport } from "next";
import GuestPage from "@/components/GuestPage";
import { guestView } from "@/lib/guest";
import { hasDb } from "@/lib/server/db";
import { standing } from "@/lib/server/venue";

// A guest's page: /g/<restaurant>/<table>, or /g/<restaurant> for collection. /g/here is the same page
// working on the data in this browser, for the owner to see what guests see.

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Menu", description: "See the menu and order.", manifest: null, robots: { index: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 5, themeColor: "#ffffff" };

export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
  const [venue, table] = (await params).path;
  // The menu arrives already drawn, so there is nothing to wait for on a slow phone connection.
  const now = venue !== "here" && hasDb() && /^[a-z0-9]{8}$/.test(venue) ? await standing(venue) : null;
  return <GuestPage venue={venue} tableId={table ?? null} initial={now && guestView(now.data, table ?? null, [], Date.now())} />;
}
