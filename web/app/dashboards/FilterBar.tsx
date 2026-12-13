// ============================================================================
// web/app/dashboards/FilterBar.tsx — one row of filters over every tile.
// ============================================================================
"use client";
// The bar's state lives in the URL (?from=&to=&f_seniority=senior&…), so a
// filtered dashboard can be bookmarked or sent to someone, and the server
// page reruns the tiles on every change. Values chosen for one filter show
// as chips; picking from the dropdown adds one, × removes it.

import { useRouter, usePathname } from "next/navigation";
import { useState, useTransition } from "react";

export type BarState = { from: string; to: string; values: Record<string, string[]> };

export function barHref(path: string, s: BarState) {
  const q = new URLSearchParams();
  if (s.from) q.set("from", s.from);
  if (s.to) q.set("to", s.to);
  for (const [k, vs] of Object.entries(s.values)) for (const v of vs) q.append(`f_${k}`, v);
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

export default function FilterBar({ state, options }: {
  state: BarState;
  options: { key: string; label: string; values: string[] }[];
}) {
  const router = useRouter();
  const path = usePathname();
  const [pending, start] = useTransition();
  // Dates are typed into local state and applied on change of a whole date
  // (a date input reports "" while half-typed).
  const [from, setFrom] = useState(state.from);
  const [to, setTo] = useState(state.to);

  const go = (next: BarState) => start(() => router.push(barHref(path, next), { scroll: false }));
  const active = !!(state.from || state.to || Object.values(state.values).some((v) => v.length));

  return (
    <form className="filter-bar" role="search" aria-label="Dashboard filters" aria-busy={pending}
      onSubmit={(e) => { e.preventDefault(); go({ ...state, from, to }); }}>
      <label className="inline">From
        <input type="date" value={from} max={to || undefined}
          onChange={(e) => { setFrom(e.target.value); if (e.target.value.length === 10 || !e.target.value) go({ ...state, from: e.target.value, to }); }} />
      </label>
      <label className="inline">To
        <input type="date" value={to} min={from || undefined}
          onChange={(e) => { setTo(e.target.value); if (e.target.value.length === 10 || !e.target.value) go({ ...state, from, to: e.target.value }); }} />
      </label>
      {options.map((o) => {
        const chosen = state.values[o.key] ?? [];
        const left = o.values.filter((v) => !chosen.includes(v));
        return (
          <span key={o.key} className="filter-bar-field">
            <select aria-label={`Filter by ${o.label}`} value="" disabled={left.length === 0}
              onChange={(e) => e.target.value && go({ ...state, from, to, values: { ...state.values, [o.key]: [...chosen, e.target.value] } })}>
              <option value="">{o.label}{chosen.length ? "" : ": all"}</option>
              {left.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
            {chosen.map((v) => (
              <span key={v} className="chip">
                <span>{v}</span>
                <button type="button" aria-label={`Remove ${o.label}: ${v}`}
                  onClick={() => go({ ...state, from, to, values: { ...state.values, [o.key]: chosen.filter((x) => x !== v) } })}>×</button>
              </span>
            ))}
          </span>
        );
      })}
      {active && (
        <button type="button" className="btn quiet"
          onClick={() => { setFrom(""); setTo(""); go({ from: "", to: "", values: {} }); }}>Clear filters</button>
      )}
      {pending && <span className="muted">Updating…</span>}
    </form>
  );
}
