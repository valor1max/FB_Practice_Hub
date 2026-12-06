// ============================================================================
// web/app/PracticeSwitcher.tsx — choose which practice the console acts for.
// ============================================================================
"use client";
// ^ A <select> needs onChange, so this is a client island. It is deliberately
//   tiny: the list of practices is fetched by the SERVER layout and passed in
//   as a prop, and the choice is persisted by a server action that writes a
//   cookie. The island itself holds no secrets and talks to no API.
//
// WHY A COOKIE: the selected practice must be visible to server components on
// every request (lib/api.ts reads it to send X-Practice). localStorage can't
// do that — it never leaves the browser. A cookie rides along with every
// request automatically, which is exactly the property we need.

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import type { Practice } from "@/lib/api";
import { selectPractice } from "./actions";

export default function PracticeSwitcher({
  practices,
  current,
}: {
  practices: Practice[];
  current: string | null;
}) {
  const router = useRouter();
  // useTransition marks the refresh as non-urgent so the select stays
  // responsive while the server re-renders the page for the new practice.
  const [pending, start] = useTransition();

  // A saved practice that no longer exists (the demo was reseeded, or the
  // practice was removed) would keep sending a dead X-Practice id: every page
  // reads empty while the dropdown claims "Firm-wide". Clear it once, so the
  // pages and the dropdown agree again.
  const stale = current !== null && !practices.some((p) => p.id === current);
  useEffect(() => {
    if (!stale) return;
    start(async () => {
      await selectPractice("");
      router.refresh();
    });
  }, [stale, router]);

  // Empty list means the firm has no practices yet — say so instead of
  // rendering an empty dropdown that looks broken.
  if (practices.length === 0) {
    return <span className="muted">No practices yet</span>;
  }

  return (
    <label className="switcher">
      <span className="muted">Practice</span>
      <select
        value={current ?? ""}
        disabled={pending}
        onChange={(e) => {
          const id = e.target.value;
          start(async () => {
            await selectPractice(id);   // writes the cookie, server-side
            router.refresh();           // re-render every server component
          });
        }}
      >
        {/* "" = firm-wide: practice-run pages will show an empty state and
            the API answers [] for scoped endpoints — fail-closed by design. */}
        <option value="">Firm-wide</option>
        {practices.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}
