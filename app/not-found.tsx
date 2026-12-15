import Link from "next/link";

export default function NotFound() {
  return (
    <main className="lock">
      <div className="col first-in" style={{ gap: 16 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="h1">There is nothing here</h1>
          <div className="mute">The address may be mistyped.</div>
        </div>
        <Link className="btn primary lg" href="/order">
          Open the till
        </Link>
      </div>
    </main>
  );
}
