"use client";
// Archive with a confirm step. Archived dashboards are hidden, not deleted;
// the reports on them are untouched.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { archiveDashboard } from "./actions";

export default function ArchiveDashboard({ id }: { id: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming) {
    return <button className="btn quiet" type="button" onClick={() => setConfirming(true)}>Archive…</button>;
  }
  return (
    <span className="confirm">
      Remove this dashboard for everyone? Its reports stay.{" "}
      <button className="btn" type="button" onClick={async () => {
        const r = await archiveDashboard(id);
        if (r.ok) { router.push("/dashboards"); router.refresh(); }
        else setError(r.error);
      }}>Archive dashboard</button>{" "}
      <button className="btn quiet" type="button" onClick={() => setConfirming(false)}>Keep it</button>
      {error && <span className="field-error"> {error}</span>}
    </span>
  );
}
