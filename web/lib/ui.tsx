// ============================================================================
// web/lib/ui.tsx — small shared pieces every module page uses.
// ============================================================================
// WHY THIS FILE EXISTS: by the third page you notice the same three things
// repeating — a header, an error state, an empty state. Extracting them now
// (after the third copy, not before the first) keeps the module pages short
// enough to read in one screen.
//
// NOTE the .tsx extension: this file contains JSX, so it can't be .ts.
// No "use client" — these are server-renderable, which keeps them usable
// from both server and client components.

import type { ReactNode } from "react";

/** Page header: title plus one line saying what the screen is for. */
export function PageHead({ title, blurb }: { title: string; blurb: string }) {
  return (
    <>
      <h1>{title}</h1>
      <p className="date">{blurb}</p>
    </>
  );
}

/**
 * Failure state. Errors explain what happened and how to fix it — they don't
 * apologize and they're never vague. The API-down case is by far the most
 * common in development, so it names the exact command.
 */
export function LoadError({ message }: { message: string }) {
  // Practice-run endpoints answer 422 "select a practice" when the switcher
  // is on Firm-wide. The API is fine in that case, so "start the API" would
  // send someone chasing the wrong problem — name the real fix instead.
  if (message.includes("select a practice")) {
    return (
      <div className="queue-empty">
        This page shows one practice at a time. Pick a practice in the switcher
        at the top right.
      </div>
    );
  }
  return (
    <div className="error-note">
      Couldn&apos;t load this data. Start the API with{" "}
      <code>cargo run --manifest-path api/Cargo.toml</code> and reload.
      <br />
      <small>{message}</small>
    </div>
  );
}

/** Empty state: an invitation to act, not a dead end. */
export function Empty({ children }: { children: ReactNode }) {
  return <div className="queue-empty">{children}</div>;
}

/**
 * A small colored status word. Used for cert status, idea status, deal stage,
 * accelerator maturity — anywhere a closed vocabulary needs a visual weight.
 *
 * DESIGN RULE (the one to keep): the word itself always carries the meaning.
 * Color is reinforcement, never the sole signal — that's both an
 * accessibility requirement and a print/screenshot requirement.
 */
export function Tag({ tone, children }: { tone: "red" | "amber" | "green" | "neutral"; children: ReactNode }) {
  return <span className={`tag ${tone}`}>{children}</span>;
}

/**
 * Formats a number as compact currency ($1.2M). Intl.NumberFormat is built
 * into the browser and the Node runtime — no library needed, and it handles
 * locale rules correctly.
 */
export function money(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

/**
 * Dates from the API arrive as ISO strings ("2026-09-17"). Rendering them
 * raw is unfriendly; `new Date(...)` on a bare date string is also a classic
 * timezone trap (it parses as UTC midnight, which can display as the previous
 * day in negative-offset zones — the whole US). Splitting the string avoids
 * the trap entirely by never constructing a Date at all.
 */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${months[Number(m) - 1]} ${Number(d)}, ${y}`;
}
