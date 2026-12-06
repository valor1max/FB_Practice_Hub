"use client";
// ============================================================================
// web/app/ActionButton.tsx — one click, one fixed server action.
// ============================================================================
// For writes that need no form: "mark followed up", "remove this window".
// The action arrives already bound to its id (action.bind(null, id) in the
// server component), so the browser can only trigger that one write.
// `confirm` adds a second click for anything that removes data.
import { useState } from "react";
import { useRouter } from "next/navigation";

type Result = { ok: true } | { ok: false; error: string };

export default function ActionButton({
  label,
  action,
  confirm,
}: {
  label: string;
  action: () => Promise<Result>;
  /** When set, the first click asks this question before acting. */
  confirm?: string;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    const r = await action();
    setBusy(false);
    setAsking(false);
    if (r.ok) router.refresh();
    else setError(r.error);
  }

  if (confirm && asking) {
    return (
      <span className="confirm">
        {confirm}{" "}
        <button className="btn" type="button" disabled={busy} onClick={run}>Yes</button>{" "}
        <button className="btn quiet" type="button" onClick={() => setAsking(false)}>No</button>
        {error && <span className="field-error"> {error}</span>}
      </span>
    );
  }
  return (
    <span>
      <button
        className="btn quiet small"
        type="button"
        disabled={busy}
        onClick={() => (confirm ? setAsking(true) : run())}
      >
        {busy ? "Saving…" : label}
      </button>
      {error && <span className="field-error"> {error}</span>}
    </span>
  );
}
