"use client";
// Archive with a confirm step, then back to the library. Archived reports
// are hidden, not deleted (the table has no DELETE grant).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { archiveReport } from "../actions";

export default function ArchiveReport({ id }: { id: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming) {
    return <button className="btn quiet" type="button" onClick={() => setConfirming(true)}>Archive…</button>;
  }
  return (
    <span className="confirm">
      Remove it from the library for everyone?{" "}
      <button className="btn" type="button" onClick={async () => {
        const r = await archiveReport(id);
        if (r.ok) router.push("/reports");
        else setError(r.error);
      }}>Archive report</button>{" "}
      <button className="btn quiet" type="button" onClick={() => setConfirming(false)}>Keep it</button>
      {error && <span className="field-error"> {error}</span>}
    </span>
  );
}
